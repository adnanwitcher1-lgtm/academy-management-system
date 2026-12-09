import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, mediaUrl } from "../lib/api";
import { ACADEMY_ADDRESS, ACADEMY_NAME } from "../lib/academy";
import { AppShell, Button, INPUT_CLS, Modal, Notice } from "../components/ui";
import QrImage from "../components/QrImage";

/* Print an ID card with a QR code for every student, and keep each student's picture (upload or live camera). */

const asList = (d) => (Array.isArray(d) ? d : d?.results ?? []);
const natural = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { numeric: true, sensitivity: "base" });
const titleCase = (s) => (s || "").toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());
const initials = (name) => (name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// Shrink a picture so it uploads fast: longest side 600px, JPEG.
function toJpeg(source, width, height, maxSide = 600) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file is not a picture.")); };
    img.src = url;
  });
}

function CameraModal({ student, onClose, onSaved }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Open the site with https:// to use the camera.");
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
        if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setReady(true);
      } catch (e) {
        setError(e?.name === "NotAllowedError" ? "The camera is blocked. Allow it for this site and try again." : e.message || "Could not start the camera.");
      }
    })();
    return () => {
      alive = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function capture() {
    const v = videoRef.current;
    setBusy(true);
    setError("");
    try {
      const blob = await toJpeg(v, v.videoWidth, v.videoHeight);
      const res = await api.uploadStudentPhoto(student.id, blob, "camera.jpg");
      onSaved(student.id, res.photo_url);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal open title={"Take a picture: " + titleCase(student.full_name)} subtitle="Ask the student to look at the camera, then press Capture." onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose} className="px-4 py-2.5 text-sm">Cancel</Button>
        <Button onClick={capture} disabled={!ready || busy} className="px-5 py-2.5 text-sm font-bold">{busy ? "Saving..." : "Capture"}</Button>
      </>}>
      <div className="space-y-3">
        <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full rounded-xl bg-slate-900 object-cover" />
        <Notice>{error}</Notice>
      </div>
    </Modal>
  );
}

function IdCard({ s }) {
  return (
    <div className="qc-card">
      <div className="qc-top">
        <img src="/keen-logo.png" alt="" />
        <div>
          <b>{ACADEMY_NAME}</b>
          <span>{ACADEMY_ADDRESS}</span>
        </div>
      </div>
      <div className="qc-body">
        <div className="qc-photo">
          {s.photo_url ? <img src={mediaUrl(s.photo_url)} alt="" /> : <span>{initials(s.full_name)}</span>}
        </div>
        <div className="qc-info">
          <strong>{titleCase(s.full_name)}</strong>
          {s.father_name ? <small>S/D of {titleCase(s.father_name)}</small> : null}
          <small>Class: <b>{s.class_label || "-"}</b></small>
          <small>Roll no: <b>{s.roll_no}</b></small>
        </div>
        <div className="qc-qr">
          <QrImage token={s.qr_token} size={84} />
        </div>
      </div>
      <div className="qc-foot">Scan this card at the gate to mark attendance</div>
    </div>
  );
}

export default function QrCards() {
  const [params] = useSearchParams();
  const onlyStudent = params.get("student") || "";
  const [rows, setRows] = useState([]);
  const [classes, setClasses] = useState([]);
  const [classFilter, setClassFilter] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(null); // null = everyone shown
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [camera, setCamera] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const fileRef = useRef(null);
  const fileFor = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [roster, cls] = await Promise.all([api.listStudentManage(), api.listSchoolClasses()]);
      setRows(asList(roster).filter((r) => r.is_claimed));
      setClasses(asList(cls));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => !onlyStudent || String(r.id) === onlyStudent)
      .filter((r) => !classFilter || String(r.school_class) === classFilter)
      .filter((r) => !q || [r.full_name, r.father_name, r.roll_no].some((v) => String(v || "").toLowerCase().includes(q)))
      .sort((a, b) => natural(a.class_label, b.class_label) || natural(a.roll_no, b.roll_no));
  }, [rows, classFilter, search, onlyStudent]);

  const chosen = picked ? shown.filter((r) => picked.has(r.id)) : shown;
  const toggle = (id) => {
    const next = new Set(picked ?? shown.map((r) => r.id));
    next.has(id) ? next.delete(id) : next.add(id);
    setPicked(next);
  };
  const withPhoto = shown.filter((r) => r.photo_url).length;

  function photoSaved(id, url) {
    setRows((list) => list.map((r) => (r.id === id ? { ...r, photo_url: url } : r)));
    setCamera(null);
    setNotice("Picture saved.");
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    const id = fileFor.current;
    e.target.value = "";
    if (!file || !id) return;
    setBusyId(id);
    setError("");
    try {
      const img = await loadImage(file);
      const blob = await toJpeg(img, img.naturalWidth, img.naturalHeight);
      const res = await api.uploadStudentPhoto(id, blob, "photo.jpg");
      photoSaved(id, res.photo_url);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function removePhoto(r) {
    if (!window.confirm(`Remove the picture of ${titleCase(r.full_name)}?`)) return;
    setBusyId(r.id);
    try {
      await api.deleteStudentPhoto(r.id);
      setRows((list) => list.map((x) => (x.id === r.id ? { ...x, photo_url: null } : x)));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <AppShell
      badge="Attendance"
      title="QR ID cards"
      subtitle="Print a card with a personal QR code for each student. Pictures are optional."
      action={<Link to="/attendance/scan" className="rounded-lg bg-keen-cyan px-4 py-2 text-sm font-bold text-keen-darkest hover:bg-keen-cyanDark">Open scanner</Link>}
    >
      <style>{css}</style>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
      <div className="space-y-4 print:hidden">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-bold text-keen-muted">
            Class
            <select className={INPUT_CLS + " mt-1 min-w-[10rem]"} value={classFilter} onChange={(e) => { setClassFilter(e.target.value); setPicked(null); }}>
              <option value="">All classes</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name + (c.section ? " " + c.section : "")}</option>)}
            </select>
          </label>
          <label className="text-xs font-bold text-keen-muted">
            Search
            <input className={INPUT_CLS + " mt-1 min-w-[14rem]"} placeholder="Name or roll no" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {onlyStudent && <Link to="/attendance/cards" className="pb-2.5 text-sm font-bold text-[#0A8F94] hover:underline">Show everyone</Link>}
          <div className="ml-auto flex items-center gap-3">
            <span className="text-sm text-keen-muted">{chosen.length} card(s) selected, {withPhoto} of {shown.length} have a picture</span>
            <Button onClick={() => window.print()} disabled={!chosen.length} className="px-5 py-2.5 text-sm font-bold">Print {chosen.length} card(s)</Button>
          </div>
        </div>
        <Notice>{error}</Notice>
        <Notice tone="success">{notice}</Notice>

        <div className="overflow-hidden rounded-2xl border border-keen-border bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wide text-keen-muted">
              <tr>
                <th className="w-10 px-3 py-2">
                  <input type="checkbox" checked={chosen.length === shown.length && shown.length > 0}
                    onChange={(e) => setPicked(e.target.checked ? null : new Set())} aria-label="Select all" />
                </th>
                <th className="px-3 py-2">Picture</th><th className="px-3 py-2">Student</th><th className="px-3 py-2">Class</th><th className="px-3 py-2">Roll no</th><th className="px-3 py-2 text-right">Picture</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-keen-border">
              {loading && <tr><td colSpan={6} className="p-6 text-center text-keen-muted">Loading...</td></tr>}
              {!loading && shown.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-keen-muted">No students match.</td></tr>}
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2"><input type="checkbox" checked={picked ? picked.has(r.id) : true} onChange={() => toggle(r.id)} /></td>
                  <td className="px-3 py-2">
                    {r.photo_url
                      ? <img src={mediaUrl(r.photo_url)} alt="" className="h-12 w-10 rounded-lg object-cover" />
                      : <div className="flex h-12 w-10 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-400">{initials(r.full_name)}</div>}
                  </td>
                  <td className="px-3 py-2 font-semibold text-keen-charcoal">{titleCase(r.full_name)}{r.father_name ? <span className="block text-xs font-normal text-keen-muted">{titleCase(r.father_name)}</span> : null}</td>
                  <td className="px-3 py-2">{r.class_label}</td>
                  <td className="px-3 py-2 font-mono">{r.roll_no}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <Button variant="secondary" disabled={busyId === r.id} onClick={() => setCamera(r)} className="px-3 py-1.5 text-xs font-bold">Camera</Button>
                      <Button variant="secondary" disabled={busyId === r.id} onClick={() => { fileFor.current = r.id; fileRef.current?.click(); }} className="px-3 py-1.5 text-xs font-bold">{busyId === r.id ? "Saving..." : "Upload"}</Button>
                      {r.photo_url && <Button variant="secondary" disabled={busyId === r.id} onClick={() => removePhoto(r)} className="px-3 py-1.5 text-xs font-bold">Remove</Button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 className="pt-2 text-sm font-extrabold text-keen-charcoal">Cards that will print</h3>
      </div>

      <div className="qc-sheet">
        {chosen.map((s) => <IdCard key={s.id} s={s} />)}
      </div>

      {camera && <CameraModal student={camera} onClose={() => setCamera(null)} onSaved={photoSaved} />}
    </AppShell>
  );
}

const css = `
.qc-sheet { display: grid; grid-template-columns: repeat(auto-fill, 85.6mm); gap: 4mm; justify-content: start; margin-top: 8px; }
.qc-card { width: 85.6mm; height: 54mm; box-sizing: border-box; border: 0.3mm solid #0A8F94; border-radius: 3mm; overflow: hidden; background: #fff; display: flex; flex-direction: column; break-inside: avoid; page-break-inside: avoid; font-family: Arial, Helvetica, sans-serif; color: #1c2530; }
.qc-top { display: flex; align-items: center; gap: 2mm; background: #0A8F94; color: #fff; padding: 1.6mm 2.5mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.qc-top img { height: 8mm; width: 8mm; border-radius: 50%; background: #fff; }
.qc-top b { display: block; font-size: 8.5pt; letter-spacing: .02em; line-height: 1.1; }
.qc-top span { display: block; font-size: 4.6pt; line-height: 1.15; opacity: .95; }
.qc-body { flex: 1; display: flex; align-items: center; gap: 2.5mm; padding: 2mm 2.5mm; }
.qc-photo { width: 21mm; height: 26mm; flex: none; border: 0.3mm solid #d9e2ec; border-radius: 1.5mm; overflow: hidden; background: #eef2f6; display: flex; align-items: center; justify-content: center; font-weight: 800; color: #94a3b8; font-size: 14pt; }
.qc-photo img { width: 100%; height: 100%; object-fit: cover; }
.qc-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .8mm; }
.qc-info strong { font-size: 9pt; line-height: 1.15; }
.qc-info small { font-size: 6.6pt; color: #3b4a5a; }
.qc-qr { flex: none; }
.qc-qr img, .qc-qr div { width: 22mm !important; height: 22mm !important; }
.qc-foot { background: #E3FAFB; text-align: center; font-size: 5.6pt; font-weight: 700; padding: .9mm 0; color: #0A6F73; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@media print {
  @page { size: A4; margin: 10mm; }
  html, body { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body * { visibility: hidden; }
  .qc-sheet, .qc-sheet * { visibility: visible; }
  .qc-sheet { position: absolute; left: 0; top: 0; margin: 0; grid-template-columns: repeat(2, 85.6mm); gap: 4mm; }
}
`;
