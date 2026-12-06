export type NormalizedBox = { x: number; y: number; width: number; height: number };

export function fieldsOverlap(a: NormalizedBox, b: NormalizedBox) {
  return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1e-8 &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1e-8;
}

export function assertSeparatedFields<T extends NormalizedBox & { page: number; id: string }>(
  fields: readonly T[], sameLayer: (left: T, right: T) => boolean,
) {
  for (const [index, left] of fields.entries()) {
    const right = fields.slice(index + 1).find(candidate =>
      left.page === candidate.page && sameLayer(left, candidate) && fieldsOverlap(left, candidate));
    if (right) throw Object.assign(Error("FIELD_OVERLAP"), { fieldIds: [left.id, right.id] });
  }
}

export function fieldPdfRectangle(field: NormalizedBox, media: NormalizedBox) {
  return {
    x: media.x + field.x * media.width,
    y: media.y + (1 - field.y - field.height) * media.height,
    width: field.width * media.width,
    height: field.height * media.height,
  };
}

export function visibleFieldBounds(media: NormalizedBox, crop: NormalizedBox): NormalizedBox {
  const left = Math.max(media.x, crop.x);
  const bottom = Math.max(media.y, crop.y);
  const right = Math.min(media.x + media.width, crop.x + crop.width);
  const top = Math.min(media.y + media.height, crop.y + crop.height);
  if (!(right > left && top > bottom)) throw Error("INVALID_PAGE");
  return {
    x: (left - media.x) / media.width,
    y: (media.y + media.height - top) / media.height,
    width: (right - left) / media.width,
    height: (top - bottom) / media.height,
  };
}

export function fieldFitsBounds(field: NormalizedBox, bounds: NormalizedBox) {
  const tolerance = 1e-8;
  return field.x >= bounds.x - tolerance && field.y >= bounds.y - tolerance &&
    field.x + field.width <= bounds.x + bounds.width + tolerance &&
    field.y + field.height <= bounds.y + bounds.height + tolerance;
}
