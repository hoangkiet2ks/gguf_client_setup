"""CPU-only ONNX phone detection + MobileSAM. No image-specific coordinates."""
import json
import sys
import time
import os
import threading
import psutil
from pathlib import Path
import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

peak_rss = 0
peak_private = 0
def watch_memory():
    global peak_rss, peak_private
    process = psutil.Process()
    while True:
        memory = process.memory_info()
        peak_rss = max(peak_rss, memory.rss)
        peak_private = max(peak_private, getattr(memory, 'private', memory.rss))
        if peak_rss > 1024**3 or peak_private > 1.2*1024**3 or psutil.virtual_memory().available < 1024**3:
            print('Auto-region stopped: memory safety budget exceeded.', file=sys.stderr, flush=True)
            os._exit(75)
        time.sleep(.025)


def session(path):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    opts.enable_cpu_mem_arena = False
    return ort.InferenceSession(str(path), opts, providers=['CPUExecutionProvider'])


def detect(image, models):
    net = session(models/'yolov8n.onnx')
    h, w = image.shape[:2]
    candidates = []
    windows = [(0, 0, w, h)]
    # Overlapping tiles preserve small phones in full-body photographs.
    side = min(640, w, h)
    xs = sorted(set(list(range(0, max(1, w-side+1), side//2))+[w-side]))
    ys = sorted(set(list(range(0, max(1, h-side+1), side//2))+[h-side]))
    windows.extend((x, y, side, side) for y in ys for x in xs)
    for x, y, cw, ch in windows:
        scale = 640/max(cw, ch)
        nw, nh = round(cw*scale), round(ch*scale)
        dx, dy = (640-nw)//2, (640-nh)//2
        canvas = np.full((640, 640, 3), 114, np.uint8)
        canvas[dy:dy+nh, dx:dx+nw] = cv2.resize(image[y:y+ch, x:x+cw], (nw, nh))
        pred = net.run(None, {'images': canvas.transpose(2,0,1)[None].astype(np.float32)/255})[0][0].T
        for row in pred[pred[:, 4+67] > .35]:
            cx, cy, bw, bh = row[:4]
            box = [max(0, x+(cx-bw/2-dx)/scale), max(0, y+(cy-bh/2-dy)/scale),
                   min(w, x+(cx+bw/2-dx)/scale), min(h, y+(cy+bh/2-dy)/scale)]
            candidates.append((box, float(row[4+67])))
    if not candidates:
        raise ValueError('Không nhận diện được điện thoại. Đã dừng, không sửa toàn ảnh thay thế.')
    boxes = [[b[0],b[1],b[2]-b[0],b[3]-b[1]] for b, _ in candidates]
    keep = cv2.dnn.NMSBoxes(boxes, [s for _,s in candidates], .35, .35)
    found = [candidates[int(i)] for i in np.array(keep).flatten()]
    if len(found) != 1:
        raise ValueError('Có nhiều vùng điện thoại khả nghi; không tự chọn nhầm người.')
    return [float(v) for v in found[0][0]], found[0][1]


def main():
    threading.Thread(target=watch_memory, daemon=True).start()
    started = time.perf_counter()
    source, destination = sys.argv[1:3]
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    models = Path(__file__).resolve().parents[2]/'.local-models'
    source_image = Image.open(source)
    if source_image.width*source_image.height > 16000000 or min(source_image.size) < 32:
        raise ValueError('Ảnh cần có từ 32 pixel mỗi chiều và không quá 16 megapixel để giới hạn RAM.')
    image = np.array(ImageOps.exif_transpose(source_image).convert('RGB'))
    box, confidence = detect(image, models)
    detected = time.perf_counter()
    h, w = image.shape[:2]
    # Run SAM on local context at native detail, not a small phone in a full frame.
    x1,y1,x2,y2 = box
    side = min(max(h,w), max(384, round(max(x2-x1,y2-y1)*3)))
    left = max(0, min(w-min(w,side), round((x1+x2-side)/2)))
    top = max(0, min(h-min(h,side), round((y1+y2-side)/2)))
    local = image[top:min(h,top+side),left:min(w,left+side)]
    lh,lw = local.shape[:2]
    encoder = session(models/'mobile_sam_image_encoder.onnx')
    # This ONNX encoder normalizes and pads, but does NOT resize to 1024.
    # Coordinates and pixels must use the same longest-side transform.
    sam_scale = 1024/max(lh,lw)
    resized = cv2.resize(local, (round(lw*sam_scale), round(lh*sam_scale)))
    embedding = encoder.run(None, {'input_image':resized.astype(np.float32)})[0]
    del encoder
    decoder = session(models/'sam_mask_decoder_multi.onnx')
    points = np.array([[[x1-left,y1-top],[x2-left,min(lh-1,y2+(y2-y1)*.4-top)]]],dtype=np.float32)
    points *= 1024/max(lh,lw)
    masks,scores,_ = decoder.run(None, dict(image_embeddings=embedding,point_coords=points,
        point_labels=np.array([[2,3]],np.float32),mask_input=np.zeros((1,1,256,256),np.float32),
        has_mask_input=np.zeros(1,np.float32),orig_im_size=np.array([lh,lw],np.float32)))
    best = int(np.argmax(scores[0]))
    local_mask = (masks[0,best] > 0).astype(np.uint8)
    # The phone is a rigid surface split by fingers: bridge its disconnected
    # visible portions, then subtract the independently detected hand below.
    contours,_ = cv2.findContours(local_mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
    if contours:
        hull = cv2.convexHull(np.concatenate(contours))
        cv2.fillConvexPoly(local_mask,hull,1)
    # Look for the adjacent holding hand; never include the upper phone as hand.
    hand_points = np.array([[[x1-(x2-x1)*.15-left,y1+(y2-y1)*.5-top],
                            [x2+(x2-x1)*.5-left,y2+(y2-y1)*.4-top],
                            [x1+(x2-x1)*.45-left,y1+(y2-y1)*.7-top]]],np.float32)
    hand_points *= 1024/max(lh,lw)
    hands,hand_scores,_ = decoder.run(None,dict(image_embeddings=embedding,point_coords=hand_points,
        point_labels=np.array([[2,3,1]],np.float32),mask_input=np.zeros((1,1,256,256),np.float32),
        has_mask_input=np.zeros(1,np.float32),orig_im_size=np.array([lh,lw],np.float32)))
    hand = (hands[0,int(np.argmax(hand_scores[0]))]>0).astype(np.uint8)
    if local_mask.mean() > .3 or local_mask.sum() < 64 or hand.mean() > .3:
        raise ValueError('Vùng nhận diện quá rộng hoặc không rõ; đã dừng trước khi tạo ảnh.')
    Image.fromarray(hand*255).save(destination/'hand-local.png')
    hand_overlay = local.copy()
    hand_overlay[hand>0] = (.6*hand_overlay[hand>0]+.4*np.array([0,255,0])).astype(np.uint8)
    Image.fromarray(hand_overlay).save(destination/'hand-overlay.png')
    mask = np.zeros((h,w),np.uint8)
    local_mask = cv2.dilate(local_mask,np.ones((5,5),np.uint8))
    protected = cv2.dilate(hand,np.ones((3,3),np.uint8))
    local_mask[protected>0] = 0
    mask[top:top+lh,left:left+lw] = local_mask
    protect = np.zeros((h,w),np.uint8)
    protect[top:top+lh,left:left+lw] = protected
    for filename, alpha in [('edit-mask.png',mask),('protect-mask.png',protect)]:
        rgba = np.full((h,w,4),255,np.uint8); rgba[:,:,3] = alpha*255
        Image.fromarray(rgba).save(destination/filename)
    Image.fromarray(mask*255).save(destination/'phone-mask.png')
    overlay = image.copy()
    overlay[mask>0] = (.6*overlay[mask>0]+.4*np.array([255,0,0])).astype(np.uint8)
    Image.fromarray(overlay).crop((left,top,left+lw,top+lh)).save(destination/'overlay.png')
    print(json.dumps({'box':box,'confidence':confidence,'detect_seconds':detected-started,
        'total_seconds':time.perf_counter()-started,'scores':scores.tolist(),'best':best,
        'peak_rss_mib':peak_rss/2**20,'peak_private_mib':peak_private/2**20}), flush=True)


if __name__ == '__main__':
    main()
