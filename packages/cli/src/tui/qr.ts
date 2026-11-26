import qrcode from "qrcode-terminal";

export function generateQrAscii(url: string, small = true): string {
  let out = "";
  qrcode.generate(url, { small }, (qr) => {
    out = qr;
  });
  return out.replace(/\s+$/g, "");
}

export function qrLines(url: string): string[] {
  const ascii = generateQrAscii(url, true);
  if (!ascii) return [];
  return ascii.split(/\r?\n/).filter((line) => line.length > 0);
}
