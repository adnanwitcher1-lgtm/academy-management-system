import { useEffect, useState } from "react";
import QRCode from "qrcode";

// What is written inside a student's QR code. The scanner page sends it back as-is.
export const qrText = (token) => "KEEN:" + token;

export async function qrDataUrl(token, width = 320) {
  return QRCode.toDataURL(qrText(token), { margin: 1, width, errorCorrectionLevel: "M" });
}

export default function QrImage({ token, size = 140, className = "", style }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    if (!token) {
      setSrc("");
      return undefined;
    }
    qrDataUrl(token, size * 3).then((url) => alive && setSrc(url)).catch(() => alive && setSrc(""));
    return () => {
      alive = false;
    };
  }, [token, size]);
  if (!src) return <div className={className} style={{ width: size, height: size, background: "#eef2f6", ...style }} />;
  return <img src={src} alt="Attendance QR code" width={size} height={size} className={className} style={{ imageRendering: "pixelated", ...style }} />;
}
