import {
  REPORT_SCHOOL_LOGO_MAX_BASE64,
  REPORT_SCHOOL_LOGO_MAX_DIMENSION,
} from "@shared/report-appearance";

export async function prepareSchoolLogo(file: File): Promise<string> {
  if (file.type !== "image/png" || file.size > 2 * 1024 * 1024) {
    throw new Error("Choose a PNG up to 2 MiB");
  }
  const header = new DataView(await file.slice(0, 24).arrayBuffer());
  if (
    header.byteLength !== 24 ||
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(12) !== 0x49484452 ||
    header.getUint32(16) > 4096 ||
    header.getUint32(20) > 4096
  ) {
    throw new Error("Unsupported PNG");
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing is unavailable");
    for (const max of [REPORT_SCHOOL_LOGO_MAX_DIMENSION, 224, 160]) {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const base64 = canvas
        .toDataURL("image/png")
        .slice("data:image/png;base64,".length);
      if (base64 && base64.length <= REPORT_SCHOOL_LOGO_MAX_BASE64) return base64;
    }
    throw new Error("School logo exceeds the report limit");
  } finally {
    image.close();
  }
}
