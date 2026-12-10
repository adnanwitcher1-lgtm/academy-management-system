import { mediaUrl } from "../lib/api";
import { ACADEMY_ADDRESS, ACADEMY_NAME } from "../lib/academy";
import QrImage from "./QrImage";

/* The printed ID card (85.6 x 54 mm). Used for the on-screen preview; the PDF is drawn on the server with the same layout. */

export const titleCase = (s) => (s || "").toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());
export const initials = (name) => (name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export default function IdCard({ card }) {
  return (
    <div className="qc-card">
      <div className="qc-top">
        <img src="/keen-logo.png" alt="" />
        <b>{ACADEMY_NAME}</b>
      </div>
      <div className="qc-body">
        <div className="qc-photo">
          {card.photo_url ? <img src={mediaUrl(card.photo_url)} alt="" /> : <span>{initials(card.name)}</span>}
        </div>
        <div className="qc-info">
          <strong>{titleCase(card.name)}</strong>
          {card.lines.filter((l) => l.text).map((l, i) => (
            <small key={i} className={l.bold ? "qc-bold" : ""}>{l.text}</small>
          ))}
        </div>
        <div className="qc-qr">
          <QrImage token={card.token} size={84} />
        </div>
      </div>
      <div className="qc-addr">{ACADEMY_ADDRESS}</div>
      <div className="qc-foot">Scan this card at the gate to mark attendance</div>
    </div>
  );
}

export const ID_CARD_CSS = `
.qc-sheet { display: grid; grid-template-columns: repeat(auto-fill, 85.6mm); gap: 4mm; justify-content: start; margin-top: 8px; }
.qc-card { width: 85.6mm; height: 54mm; box-sizing: border-box; border: 0.3mm solid #0A8F94; border-radius: 3mm; overflow: hidden; background: #fff; display: flex; flex-direction: column; font-family: Arial, Helvetica, sans-serif; color: #1c2530; }
.qc-top { position: relative; display: flex; align-items: center; justify-content: center; background: #0A8F94; color: #fff; height: 12mm; flex: none; }
.qc-top img { position: absolute; left: 2.5mm; top: 1mm; height: 10mm; width: 10mm; border-radius: 50%; background: #fff; }
.qc-top b { font-size: 10pt; letter-spacing: .02em; line-height: 1.1; }
.qc-body { flex: 1; min-height: 0; display: flex; align-items: center; gap: 3mm; padding: 0 2.8mm; }
.qc-photo { width: 21mm; height: 26mm; flex: none; border: 0.3mm solid #d9e2ec; border-radius: 1.5mm; overflow: hidden; background: #eef2f6; display: flex; align-items: center; justify-content: center; font-weight: 800; color: #94a3b8; font-size: 16pt; }
.qc-photo img { width: 100%; height: 100%; object-fit: cover; object-position: center top; }
.qc-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .7mm; }
.qc-info strong { font-size: 9.5pt; line-height: 1.1; margin-bottom: .8mm; }
.qc-info small { font-size: 6.8pt; color: #3b4a5a; line-height: 1.2; }
.qc-info .qc-bold { font-weight: 700; color: #1c2530; }
.qc-qr { flex: none; }
.qc-qr img, .qc-qr div { width: 22mm !important; height: 22mm !important; }
.qc-addr { flex: none; margin: 0 3mm; border-top: 0.2mm solid #d9e2ec; text-align: center; font-size: 4.9pt; line-height: 1; padding: 1.1mm 0 1.2mm; color: #3b4a5a; white-space: nowrap; overflow: hidden; }
.qc-foot { flex: none; background: #E3FAFB; text-align: center; font-size: 5.6pt; font-weight: 700; height: 4.6mm; line-height: 4.6mm; color: #0A6F73; }
`;
