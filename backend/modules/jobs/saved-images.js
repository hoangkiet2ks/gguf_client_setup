// SaveImage IDs differ between Rapid and Qwen 2.1. Ignore preview nodes.
function savedImages(entry) {
  const graph = entry?.prompt?.[2];
  return Object.entries(entry?.outputs || {}).flatMap(([id, output]) => {
    if (graph && graph[id]?.class_type !== 'SaveImage') return [];
    return (output.images || []).filter(image =>
      image?.filename && (!image.type || image.type === 'output'));
  });
}

module.exports = { savedImages };
