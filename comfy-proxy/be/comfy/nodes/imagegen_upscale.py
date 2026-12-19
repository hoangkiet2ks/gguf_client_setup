import logging
import time

import torch
import torch.nn.functional as F


class ImageGenCuda125:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"image": ("IMAGE",)}}

    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "upscale"
    CATEGORY = "ImageGen"

    @torch.inference_mode()
    def upscale(self, image):
        start = time.perf_counter()
        try:
            if not torch.cuda.is_available():
                logging.warning("[ImageGen] CUDA unavailable, keeping original")
                return (image,)
            device = image.device if image.is_cuda else torch.device("cuda", torch.cuda.current_device())
            batch, h, w, channels = image.shape
            size = (round(h * 1.25), round(w * 1.25))
            # Allow for float32 input, output and scratch, leaving headroom for ComfyUI.
            required = 4 * batch * channels * (h * w + 2 * size[0] * size[1])
            free, _ = torch.cuda.mem_get_info(device)
            if free < required + 256 * 1024**2:
                logging.warning("[ImageGen] Low VRAM (%d MiB free), keeping original", free >> 20)
                return (image,)
            pixels = image.to(device=device, dtype=torch.float32).movedim(-1, 1)
            result = F.interpolate(pixels, size=size, mode="bicubic", align_corners=False)
            result = result.clamp_(0, 1).movedim(1, -1).to(image)
            logging.info("[ImageGen] CUDA upscale %dx%d -> %dx%d in %.1f ms",
                         w, h, size[1], size[0], (time.perf_counter() - start) * 1000)
            return (result,)
        except RuntimeError as exc:
            logging.warning("[ImageGen] CUDA upscale skipped (%s), keeping original", type(exc).__name__)
            return (image,)


NODE_CLASS_MAPPINGS = {"ImageGenCuda125": ImageGenCuda125}
