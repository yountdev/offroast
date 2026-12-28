const size = 64;

export function photoEdge(image: HTMLImageElement): string | null {
  if (!image.naturalWidth || !image.naturalHeight) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    const edges: number[] = [];
    for (let i = 0; i < size; i++) {
      edges.push(i, size * (size - 1) + i, size * i, size * i + size - 1);
    }
    if (edges.some((p) => data[p * 4 + 3] < 250)) return null;

    // Allow small compression variations around the median edge color.
    const rgb = [0, 1, 2].map((channel) => {
      const values = edges.map((p) => data[p * 4 + channel]).sort((a, b) => a - b);
      return values[values.length / 2];
    });
    if (edges.some((p) => rgb.some((value, channel) => Math.abs(data[p * 4 + channel] - value) > 13))) return null;
    return `rgb(${rgb.join(", ")})`;
  } catch {
    return null;
  }
}
