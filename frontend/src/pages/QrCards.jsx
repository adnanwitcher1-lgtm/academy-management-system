import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, downloadPdf, mediaUrl } from "../lib/api";
import { AppShell, Button, FormItem, INPUT_CLS, Modal, Notice } from "../components/ui";
import AttendanceTimings from "../components/AttendanceTimings";
import IdCard, { ID_CARD_CSS, initials, titleCase } from "../components/IdCard";

/* ID cards with a QR code for students, teachers and hand-made cards. Admin only:
   edit the text, set the picture (camera or upload), print or download one card or many. */

const asList = (d) => (Array.isArray(d) ? d : d?.results ?? []);
const natural = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { numeric: true, sensitivity: "base" });
const PREVIEW_LIMIT = 12;

const TABS = [
  { id: "student", label: "Students" },
  { id: "teacher", label: "Teachers" },
  { id: "custom", label: "Other cards" },
];

const PHOTO_API = {
  student: { up: (id, blob) => api.uploadStudentPhoto(id, blob), del: (id) => api.deleteStudentPhoto(id) },
  teacher: { up: (id, blob) => api.uploadTeacherPhoto(id, blob), del: (id) => api.deleteTeacherPhoto(id) },
  custom: { up: (id, blob) => api.uploadCustomCardPhoto(id, blob), del: (id) => api.deleteCustomCardPhoto(id) },
};

// Make every picture the same shape: 3:4, cropped around the middle but leaning to the top (faces), then shrunk.
function toCardJpeg(source, width, height) {
  const ratio = 3 / 4;
  let sw = width;
  let sh = height;
  let sx = 0;
  let sy = 0;
  if (width / height > ratio) {
    sw = Math.round(height * ratio);
    sx = Math.round((width - sw) / 2);
  } else {
    sh = Math.round(width / ratio);
    sy = Math.round((height - sh) * 0.2);
  }
  const scale = Math.min(1, 600 / sh);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  canvas.getContext("2d").drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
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

function toStudent(r) {
  return {
    key: "student:" + r.id, kind: "student", id: r.id, name: r.full_name, photo_url: r.photo_url, token: r.qr_token,
    sort: [r.class_label, r.roll_no], search: [r.full_name, r.father_name, r.roll_no],
    class_id: String(r.school_class || ""),
    meta: [titleCase(r.father_name), r.class_label],
    sub: titleCase(r.father_name),
    lines: [
      { text: r.father_name ? "S/D of " + titleCase(r.father_name) : "" },
      { text: r.class_label ? "Class: " + r.class_label : "" },
      { text: "Roll no: " + r.roll_no, bold: true },
    ],
    raw: r,
  };
}
function toTeacher(t) {
  const name = [t.first_name, t.last_name].filter(Boolean).join(" ") || t.username;
  return {
    key: "teacher:" + t.id, kind: "teacher", id: t.id, name, photo_url: t.photo_url, token: t.qr_token,
    sort: ["", name], search: [name, t.designation, t.subject_specialization],
    sub: t.designation || "Teacher",
    lines: [
      { text: t.designation || "Teacher", bold: true },
      { text: t.subject_specialization },
      { text: "ID: T-" + String(t.id).padStart(3, "0") },
    ],
    raw: t,
  };
}
function toCustom(k) {
  const kind = k.kind || "other";
  const extras = (k.extra || []).map((x) => ({ text: x.label && x.value ? x.label + ": " + x.value : x.value || x.label }));
  const lines =
    kind === "student"
      ? [{ text: k.father_name ? "S/D of " + titleCase(k.father_name) : "" }, { text: k.class_label ? "Class: " + k.class_label : "" }, { text: k.id_number ? "Roll no: " + k.id_number : "", bold: true }]
      : [{ text: k.designation, bold: true }, { text: k.detail }, { text: k.id_number ? "ID: " + k.id_number : "" }];
  return {
    key: "custom:" + k.id, kind: "custom", cardKind: kind, id: k.id, name: k.name, photo_url: k.photo_url, token: k.qr_token,
    sort: [kind === "student" ? k.class_label : "", k.name], search: [k.name, k.designation, k.detail, k.father_name, k.class_label, k.id_number],
    sub: kind === "student" ? [k.class_label, k.id_number].filter(Boolean).join(" - ") : k.designation,
    lines: [...lines, ...extras],
    raw: k,
  };
}

function CameraModal({ card, onClose, onBlob }) {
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
      await onBlob(await toCardJpeg(v, v.videoWidth, v.videoHeight));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal open title={"Take a picture: " + titleCase(card.name)} subtitle="Ask them to look at the camera, then press Capture. It is cropped to fit the card." onClose={onClose}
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

const FIELDS = {
  student: [
    ["full_name", "Name", true], ["father_name", "Father name"], ["roll_no", "Roll no", true],
  ],
  teacher: [
    ["first_name", "First name", true], ["last_name", "Last name"], ["designation", "Designation (printed on the card)"], ["subject_specialization", "Subject"],
  ],
  custom: [
    ["name", "Name", true], ["designation", "Designation"], ["detail", "Phone / department (printed under it)"], ["id_number", "ID number"],
  ],
  custom_student: [
    ["name", "Name", true], ["father_name", "Father name"], ["class_label", "Class"], ["id_number", "Roll no"],
  ],
  custom_teacher: [
    ["name", "Name", true], ["designation", "Designation"], ["detail", "Subject / phone"], ["id_number", "ID number"],
  ],
};
const fieldsFor = (kind, cardKind) => (kind === "custom" && cardKind !== "other" ? FIELDS["custom_" + cardKind] : FIELDS[kind]);

function EditModal({ card, kind, cardKind = "other", onClose, onSaved }) {
  const isNew = !card;
  const fields = fieldsFor(kind, card?.cardKind || cardKind);
  const [form, setForm] = useState(() => {
    const src = card?.raw || {};
    return Object.fromEntries(fields.map(([k]) => [k, src[k] ?? ""]));
  });
  const [extra, setExtra] = useState(() => (card?.raw?.extra || []).map((x) => ({ ...x })));
  const [photo, setPhoto] = useState(null); // { blob, url } picked but not yet saved
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => () => { if (photo?.url) URL.revokeObjectURL(photo.url); }, [photo]);

  const setExtraAt = (i, key, value) => setExtra((list) => list.map((x, j) => (j === i ? { ...x, [key]: value } : x)));

  function takePhoto(blob) {
    setPhoto({ blob, url: URL.createObjectURL(blob) });
    setCamera(false);
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const img = await loadImage(file);
      takePhoto(await toCardJpeg(img, img.naturalWidth, img.naturalHeight));
    } catch (err) {
      setError(err.message);
    }
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      let saved;
      if (kind === "student") saved = await api.updateStudentRoster(card.id, form);
      else if (kind === "teacher") saved = await api.updateTeacherProfile(card.id, form);
      else {
        const body = { ...form, kind: card?.cardKind || cardKind, extra: extra.filter((x) => x.label.trim() || x.value.trim()) };
        saved = isNew ? await api.createCustomCard(body) : await api.updateCustomCard(card.id, body);
      }
      if (photo?.blob) {
        const id = kind === "custom" ? saved.id : card.id;
        await PHOTO_API[kind].up(id, photo.blob);
      }
      onSaved(kind, saved);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const shownPhoto = photo?.url || (card?.photo_url ? mediaUrl(card.photo_url) : "");

  return (
    <>
      <Modal open title={isNew ? "New " + cardKind + " card" : "Edit card: " + titleCase(card.name)} onClose={onClose}
        subtitle={kind === "custom" ? "A card you make by hand gets its own unique QR code. It does not change any student or teacher record." : "This also updates the " + kind + "'s record."}
        footer={<>
          <Button variant="secondary" onClick={onClose} className="px-4 py-2.5 text-sm">Cancel</Button>
          <Button onClick={save} disabled={busy} className="px-5 py-2.5 text-sm font-bold">{busy ? "Saving..." : "Save"}</Button>
        </>}>
        <div className="space-y-5">
          <div className="flex items-center gap-4">
            {shownPhoto
              ? <img src={shownPhoto} alt="" className="h-28 w-[5.25rem] rounded-xl border border-keen-border object-cover object-top" />
              : <div className="flex h-28 w-[5.25rem] items-center justify-center rounded-xl bg-slate-100 text-2xl font-extrabold text-slate-400">{initials(form.name || form.full_name || form.first_name)}</div>}
            <div className="space-y-2">
              <p className="text-sm font-bold text-keen-charcoal">Picture <span className="font-normal text-keen-muted">(optional, fitted to the card automatically)</span></p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setCamera(true)} className="px-3 py-1.5 text-xs font-bold">Camera</Button>
                <Button variant="secondary" onClick={() => fileRef.current?.click()} className="px-3 py-1.5 text-xs font-bold">Upload</Button>
                {photo && <Button variant="secondary" onClick={() => setPhoto(null)} className="px-3 py-1.5 text-xs font-bold">Undo</Button>}
              </div>
              {photo && <p className="text-xs font-semibold text-emerald-700">The new picture is saved when you press Save.</p>}
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map(([k, label, required]) => (
              <FormItem key={k} label={label} required={required}>
                <input className={INPUT_CLS} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
              </FormItem>
            ))}
          </div>

          {kind === "custom" && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-bold text-keen-charcoal">Your own fields <span className="font-normal text-keen-muted">(printed on the card, up to 6)</span></p>
                <Button variant="secondary" disabled={extra.length >= 6} onClick={() => setExtra((l) => [...l, { label: "", value: "" }])} className="px-3 py-1.5 text-xs font-bold">+ Add field</Button>
              </div>
              {extra.length === 0 && <p className="text-xs text-keen-muted">For example: Blood group = B+, Route = North, Joining date = 1 Jan 2026.</p>}
              <div className="space-y-2">
                {extra.map((x, i) => (
                  <div key={i} className="flex gap-2">
                    <input className={INPUT_CLS + " max-w-[10rem]"} placeholder="Field name" value={x.label} onChange={(e) => setExtraAt(i, "label", e.target.value)} />
                    <input className={INPUT_CLS} placeholder="Value" value={x.value} onChange={(e) => setExtraAt(i, "value", e.target.value)} />
                    <button type="button" onClick={() => setExtra((l) => l.filter((_, j) => j !== i))} className="px-2 text-lg font-bold text-red-600" aria-label="Remove field">&times;</button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <Notice>{error}</Notice>
        </div>
      </Modal>
      {camera && <CameraModal card={{ name: form.name || form.full_name || form.first_name || "" }} onClose={() => setCamera(false)} onBlob={async (blob) => takePhoto(blob)} />}
    </>
  );
}

export default function QrCards() {
  const [params] = useSearchParams();
  const onlyStudent = params.get("student") || "";
  const [tab, setTab] = useState("student");
  const [students, setStudents] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [customs, setCustoms] = useState([]);
  const [classes, setClasses] = useState([]);
  const [classFilter, setClassFilter] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(null); // null = every card shown
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [camera, setCamera] = useState(null);
  const [editing, setEditing] = useState(null); // {card|null, kind, cardKind}
  const [chooser, setChooser] = useState(false); // "whose card?" step of + New card
  const [timings, setTimings] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const fileRef = useRef(null);
  const fileFor = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [roster, cls, tch, cus] = await Promise.all([
        api.listStudentManage(), api.listSchoolClasses(), api.listTeacherProfiles(), api.listCustomCards(),
      ]);
      setStudents(asList(roster).filter((r) => r.is_claimed).map(toStudent));
      setClasses(asList(cls));
      setTeachers(asList(tch).map(toTeacher));
      setCustoms(asList(cus).map(toCustom));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const manual = (k) => customs.filter((c) => c.cardKind === k);
  const lists = { student: [...students, ...manual("student")], teacher: [...teachers, ...manual("teacher")], custom: manual("other") };
  const all = lists[tab];
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all
      .filter((c) => tab !== "student" || !onlyStudent || String(c.id) === onlyStudent)
      .filter((c) => tab !== "student" || !classFilter || c.class_id === classFilter)
      .filter((c) => !q || c.search.some((v) => String(v || "").toLowerCase().includes(q)))
      .sort((a, b) => natural(a.sort[0], b.sort[0]) || natural(a.sort[1], b.sort[1]));
  }, [all, tab, classFilter, search, onlyStudent]);

  const chosen = picked ? shown.filter((c) => picked.has(c.key)) : shown;
  const toggle = (key) => {
    const next = new Set(picked ?? shown.map((c) => c.key));
    next.has(key) ? next.delete(key) : next.add(key);
    setPicked(next);
  };
  const withPhoto = shown.filter((c) => c.photo_url).length;

  const patchCard = (card, photo_url) => {
    const upd = (list) => list.map((c) => (c.key === card.key ? { ...c, photo_url, raw: { ...c.raw, photo_url } } : c));
    if (card.kind === "student") setStudents(upd);
    else if (card.kind === "teacher") setTeachers(upd);
    else setCustoms(upd);
  };

  async function savePhoto(card, blob) {
    const res = await PHOTO_API[card.kind].up(card.id, blob);
    patchCard(card, res.photo_url);
    setNotice("Picture saved.");
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    const card = fileFor.current;
    e.target.value = "";
    if (!file || !card) return;
    setBusyKey(card.key);
    setError("");
    try {
      const img = await loadImage(file);
      await savePhoto(card, await toCardJpeg(img, img.naturalWidth, img.naturalHeight));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyKey(null);
    }
  }

  async function removePhoto(card) {
    if (!window.confirm(`Remove the picture of ${titleCase(card.name)}?`)) return;
    setBusyKey(card.key);
    try {
      await PHOTO_API[card.kind].del(card.id);
      patchCard(card, null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyKey(null);
    }
  }

  async function removeCustom(card) {
    if (!window.confirm(`Delete the card of ${card.name}?`)) return;
    try {
      await api.deleteCustomCard(card.id);
      setCustoms((l) => l.filter((c) => c.id !== card.id));
    } catch (e) {
      setError(e.message);
    }
  }

  function afterEdit(kind, saved) {
    setEditing(null);
    if (kind === "custom" && saved?.kind) {
      setTab({ student: "student", teacher: "teacher", other: "custom" }[saved.kind] || "custom");
      setPicked(null);
      setSearch("");
      setClassFilter("");
    }
    setNotice("Card saved.");
    // Re-read the lists so every card shows exactly what is stored.
    if (kind === "custom") api.listCustomCards().then((d) => setCustoms(asList(d).map(toCustom)));
    else load();
    return saved;
  }

  function pdfPath(cards) {
    const ids = (kind) => cards.filter((c) => c.kind === kind).map((c) => c.id).join(",");
    return `/api/auth/cards/pdf/?student=${ids("student")}&teacher=${ids("teacher")}&custom=${ids("custom")}`;
  }
  async function pdf(cards, { open }) {
    setError("");
    try {
      await downloadPdf(pdfPath(cards), cards.length === 1 ? "id-card.pdf" : "id-cards.pdf", { open });
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <AppShell
      badge="Attendance"
      title="QR ID cards"
      subtitle="Cards for students, teachers and anyone else. Each has its own unique QR code."
      action={
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setTimings(true)} className="px-4 py-2 text-sm font-bold">Timings</Button>
          <Link to="/attendance/scan" className="rounded-lg bg-keen-cyan px-4 py-2 text-sm font-bold text-keen-darkest hover:bg-keen-cyanDark">Open scanner</Link>
        </div>
      }
    >
      <style>{ID_CARD_CSS}</style>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
      <div className="space-y-4">
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1 sm:w-fit">
          {TABS.map((t) => (
            <button key={t.id} type="button" onClick={() => { setTab(t.id); setPicked(null); setSearch(""); }}
              className={"rounded-lg px-4 py-2 text-sm font-bold " + (tab === t.id ? "bg-white text-keen-charcoal shadow-sm" : "text-keen-muted hover:text-keen-charcoal")}>
              {t.label} <span className="ml-1 text-xs font-semibold text-keen-muted">{lists[t.id].length}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {tab === "student" && (
            <label className="text-xs font-bold text-keen-muted">
              Class
              <select className={INPUT_CLS + " mt-1 min-w-[10rem]"} value={classFilter} onChange={(e) => { setClassFilter(e.target.value); setPicked(null); }}>
                <option value="">All classes</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name + (c.section ? " " + c.section : "")}</option>)}
              </select>
            </label>
          )}
          <label className="text-xs font-bold text-keen-muted">
            Search
            <input className={INPUT_CLS + " mt-1 min-w-[14rem]"} placeholder="Name, roll no, designation" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {tab === "student" && onlyStudent && <Link to="/attendance/cards" className="pb-2.5 text-sm font-bold text-[#0A8F94] hover:underline">Show everyone</Link>}
          <Button onClick={() => setChooser(true)} className="px-4 py-2.5 text-sm font-bold">+ New card</Button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-sm text-keen-muted">{chosen.length} selected, {withPhoto} of {shown.length} have a picture</span>
            <Button variant="secondary" disabled={!chosen.length} onClick={() => pdf(chosen, { open: false })} className="px-4 py-2.5 text-sm font-bold">Download PDF</Button>
            <Button disabled={!chosen.length} onClick={() => pdf(chosen, { open: true })} className="px-5 py-2.5 text-sm font-bold">Print {chosen.length} card(s)</Button>
          </div>
        </div>
        <Notice>{error}</Notice>
        <Notice tone="success">{notice}</Notice>

        <div className="overflow-x-auto rounded-2xl border border-keen-border bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wide text-keen-muted">
              <tr>
                <th className="w-10 px-3 py-2">
                  <input type="checkbox" checked={chosen.length === shown.length && shown.length > 0}
                    onChange={(e) => setPicked(e.target.checked ? null : new Set())} aria-label="Select all" />
                </th>
                <th className="px-3 py-2">Picture</th>
                <th className="px-3 py-2">{tab === "student" ? "Student" : "Name"}</th>
                <th className="px-3 py-2">{tab === "student" ? "Class / Roll no" : "Designation"}</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-keen-border">
              {loading && <tr><td colSpan={5} className="p-6 text-center text-keen-muted">Loading...</td></tr>}
              {!loading && shown.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-keen-muted">{tab === "custom" ? "No cards yet. Use + New card." : "Nothing matches."}</td></tr>}
              {shown.map((c) => (
                <tr key={c.key}>
                  <td className="px-3 py-2"><input type="checkbox" checked={picked ? picked.has(c.key) : true} onChange={() => toggle(c.key)} /></td>
                  <td className="px-3 py-2">
                    {c.photo_url
                      ? <img src={mediaUrl(c.photo_url)} alt="" className="h-14 w-11 rounded-lg object-cover object-top" />
                      : <div className="flex h-14 w-11 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-400">{initials(c.name)}</div>}
                  </td>
                  <td className="px-3 py-2 font-semibold text-keen-charcoal">
                    {titleCase(c.name)}
                    {c.kind === "custom" && c.cardKind !== "other" ? <span className="ml-2 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-800">Manual</span> : null}
                    {c.kind === "student" && c.sub ? <span className="block text-xs font-normal text-keen-muted">{c.sub}</span> : null}
                    {c.kind === "custom" && c.cardKind === "student" && c.raw.father_name ? <span className="block text-xs font-normal text-keen-muted">{titleCase(c.raw.father_name)}</span> : null}
                  </td>
                  <td className="px-3 py-2">
                    {c.kind === "student" ? <>{c.raw.class_label}<span className="ml-2 font-mono text-xs text-keen-muted">{c.raw.roll_no}</span></> : c.sub}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <Button variant="secondary" disabled={busyKey === c.key} onClick={() => setCamera(c)} className="px-2.5 py-1.5 text-xs font-bold">Camera</Button>
                      <Button variant="secondary" disabled={busyKey === c.key} onClick={() => { fileFor.current = c; fileRef.current?.click(); }} className="px-2.5 py-1.5 text-xs font-bold">{busyKey === c.key ? "Saving..." : "Upload"}</Button>
                      {c.photo_url && <Button variant="secondary" disabled={busyKey === c.key} onClick={() => removePhoto(c)} className="px-2.5 py-1.5 text-xs font-bold">Remove pic</Button>}
                      <Button variant="secondary" onClick={() => setEditing({ card: c, kind: c.kind, cardKind: c.cardKind })} className="px-2.5 py-1.5 text-xs font-bold">Edit</Button>
                      <Button variant="secondary" onClick={() => pdf([c], { open: true })} className="px-2.5 py-1.5 text-xs font-bold">Print</Button>
                      <Button variant="secondary" onClick={() => pdf([c], { open: false })} className="px-2.5 py-1.5 text-xs font-bold">PDF</Button>
                      {c.kind === "custom" && <Button variant="secondary" onClick={() => removeCustom(c)} className="px-2.5 py-1.5 text-xs font-bold text-red-600">Delete</Button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {chosen.length > 0 && (
          <>
            <h3 className="pt-2 text-sm font-extrabold text-keen-charcoal">
              Preview {chosen.length > PREVIEW_LIMIT ? `(first ${PREVIEW_LIMIT} of ${chosen.length})` : ""}
            </h3>
            <div className="qc-sheet">
              {chosen.slice(0, PREVIEW_LIMIT).map((c) => <IdCard key={c.key} card={c} />)}
            </div>
          </>
        )}
      </div>

      {camera && <CameraModal card={camera} onClose={() => setCamera(null)} onBlob={async (blob) => { await savePhoto(camera, blob); setCamera(null); }} />}
      {chooser && (
        <Modal open title="New card" subtitle="Whose card is it? The card is added to that tab." onClose={() => setChooser(false)}
          footer={<Button variant="secondary" onClick={() => setChooser(false)} className="px-4 py-2.5 text-sm">Cancel</Button>}>
          <div className="grid gap-3 sm:grid-cols-3">
            {[["student", "Student card", "Name, father name, class, roll no"], ["teacher", "Teacher card", "Name, designation, subject"], ["other", "Other card", "Office staff, guest, anyone else"]].map(([id, label, hint]) => (
              <button key={id} type="button"
                onClick={() => { setChooser(false); setEditing({ card: null, kind: "custom", cardKind: id }); }}
                className="rounded-xl border border-keen-border bg-white p-4 text-left hover:border-[#0A8F94] hover:bg-[#E3FAFB]">
                <span className="block text-base font-extrabold text-keen-charcoal">{label}</span>
                <span className="mt-1 block text-xs text-keen-muted">{hint}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {editing && <EditModal card={editing.card} kind={editing.kind} cardKind={editing.cardKind} onClose={() => setEditing(null)} onSaved={afterEdit} />}
      <AttendanceTimings open={timings} onClose={() => setTimings(false)} />
    </AppShell>
  );
}
