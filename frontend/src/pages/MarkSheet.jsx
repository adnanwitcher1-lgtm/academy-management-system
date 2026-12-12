import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { printLandscape } from "../lib/print";
import { ACADEMY_ADDRESS, ACADEMY_NAME } from "../lib/academy";
import { AppShell, Button, FormItem, INPUT_CLS, Notice } from "../components/ui";

/* A printable mark sheet in the academy's paper format: one class, one subject, the tests you pick as columns
   (T-1, T-2 ...), a Date row and a Total Marks row on top, then Obtained / Total / Percentage per student. */

const asList = (d) => (Array.isArray(d) ? d : d?.results ?? []);
const num = (n) => String(Math.round(Number(n) * 100) / 100);
const shortDate = (iso) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" }) : "");
const titleCase = (s) => (s || "").toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());

export default function MarkSheet() {
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [exams, setExams] = useState([]);
  const [classId, setClassId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [picked, setPicked] = useState([]);
  const [title, setTitle] = useState("Mark Sheet (Weekly Assessment)");
  const [sheets, setSheets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([api.listSchoolClasses(), api.listSubjects(), api.listExams()])
      .then(([c, s, e]) => { setClasses(asList(c)); setSubjects(asList(s)); setExams(asList(e)); })
      .catch((err) => setError(err.message));
  }, []);

  const classSubjects = useMemo(() => subjects.filter((s) => String(s.school_class) === classId), [subjects, classId]);
  const classExams = useMemo(
    () => exams.filter((e) => !e.school_class || String(e.school_class) === classId).sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id - b.id),
    [exams, classId]
  );
  const classLabel = (() => { const c = classes.find((x) => String(x.id) === classId); return c ? c.name + (c.section ? " " + c.section : "") : ""; })();

  const toggleExam = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  useEffect(() => {
    if (!classId || !subjectId || picked.length === 0) { setSheets([]); return; }
    let alive = true;
    setLoading(true);
    setError("");
    const subs = subjectId === "all" ? classSubjects : classSubjects.filter((s) => String(s.id) === subjectId);
    const chosen = classExams.filter((e) => picked.includes(e.id));
    (async () => {
      try {
        const out = [];
        for (const sub of subs) {
          const data = await Promise.all(chosen.map((e) => api.marksClassSheet(e.id, sub.id)));
          const students = (data[0]?.students ?? []).map((st) => ({
            name: st.name, roll_no: st.roll_no,
            marks: data.map((d) => d.students.find((x) => x.student === st.student)?.obtained_marks ?? null),
          }));
          out.push({
            subject: sub,
            tests: chosen.map((e, i) => ({
              id: e.id, name: e.name,
              date: data[i].date || e.date,
              total: data[i].students.some((x) => x.obtained_marks != null) ? data[i].total_marks : null,
            })),
            students,
          });
        }
        if (alive) setSheets(out);
      } catch (e) {
        if (alive) setError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [classId, subjectId, picked, classExams, classSubjects]);

  return (
    <AppShell
      badge="Exams"
      title="Mark sheet"
      subtitle="Pick a class, a subject and the tests. Only those tests become columns, followed by obtained marks, total and percentage."
      action={
        <div className="flex gap-2">
          <Link to="/exams" className="rounded-lg border border-keen-border bg-white px-4 py-2 text-sm font-bold text-keen-charcoal hover:bg-slate-50">Back to exams</Link>
          <Button onClick={printLandscape} disabled={!sheets.length} className="px-5 py-2 text-sm font-bold">Print (landscape)</Button>
        </div>
      }
    >
      <style>{css}</style>
      <div className="space-y-4 print:hidden">
        <div className="grid gap-4 sm:grid-cols-3">
          <FormItem label="Class">
            <select className={INPUT_CLS} value={classId} onChange={(e) => { setClassId(e.target.value); setSubjectId(""); setPicked([]); }}>
              <option value="">Select class</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name + (c.section ? " " + c.section : "")}</option>)}
            </select>
          </FormItem>
          <FormItem label="Subject">
            <select className={INPUT_CLS} value={subjectId} onChange={(e) => setSubjectId(e.target.value)} disabled={!classId}>
              <option value="">Select subject</option>
              {classSubjects.length > 1 && <option value="all">All subjects (a page for each)</option>}
              {classSubjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </FormItem>
          <FormItem label="Heading">
            <input className={INPUT_CLS} value={title} onChange={(e) => setTitle(e.target.value)} />
          </FormItem>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-keen-muted">Tests (tick the ones you want as columns)</p>
          {!classId && <p className="text-sm text-keen-muted">Select a class first.</p>}
          {classId && classExams.length === 0 && <p className="text-sm text-keen-muted">This class has no tests yet.</p>}
          <div className="flex flex-wrap gap-2">
            {classExams.map((e) => (
              <label key={e.id} className={"flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm " + (picked.includes(e.id) ? "border-[#0A8F94] bg-[#E3FAFB] font-bold" : "border-keen-border bg-white")}>
                <input type="checkbox" checked={picked.includes(e.id)} onChange={() => toggleExam(e.id)} />
                {e.name} <span className="text-xs font-normal text-keen-muted">{shortDate(e.date)}</span>
              </label>
            ))}
          </div>
        </div>
        <Notice>{error}</Notice>
        {loading && <p className="text-sm text-keen-muted">Loading marks...</p>}
        {!loading && classId && subjectId && picked.length === 0 && <p className="text-sm text-keen-muted">Tick at least one test.</p>}
      </div>

      <div className="ms-root">
        {sheets.map((sh) => <Sheet key={sh.subject.id} sh={sh} title={title} classLabel={classLabel} />)}
      </div>
    </AppShell>
  );
}

function Sheet({ sh, title, classLabel }) {
  const rows = sh.students.map((st) => {
    let got = 0;
    let out = 0;
    st.marks.forEach((m, i) => {
      if (m != null && sh.tests[i].total != null) { got += Number(m); out += Number(sh.tests[i].total); }
    });
    return { ...st, got, out, pct: out ? Math.round((got / out) * 1000) / 10 : null, any: out > 0 };
  });
  const n = sh.tests.length;
  return (
    <section className="ms-page">
      <div className="ms-head">
        <img src="/keen-logo-round.png" alt="" />
        <h1>{ACADEMY_NAME}</h1>
        <img src="/keen-logo-round.png" alt="" />
      </div>
      <p className="ms-addr">{ACADEMY_ADDRESS}</p>
      <h2 className="ms-title">{title}</h2>
      <div className="ms-meta">
        <span>Teacher Name: <b>{sh.subject.teacher_name ? titleCase(sh.subject.teacher_name) : ""}</b></span>
        <span>Subject: <b>{sh.subject.name}</b></span>
        <span>Class: <b>{classLabel}</b></span>
      </div>
      <table className="ms-table">
        <thead>
          <tr className="ms-plain">
            <th colSpan={2} className="ms-lab">Date</th>
            {sh.tests.map((t) => <td key={t.id} className="ms-c">{shortDate(t.date)}</td>)}
            <td colSpan={3} />
          </tr>
          <tr className="ms-plain">
            <th colSpan={2} className="ms-lab">Total Marks</th>
            {sh.tests.map((t) => <td key={t.id} className="ms-c"><b>{t.total != null ? num(t.total) : "-"}</b></td>)}
            <td colSpan={3} />
          </tr>
          <tr className="ms-band">
            <th className="ms-roll">Roll</th>
            <th className="ms-name">Student's Name</th>
            {sh.tests.map((t, i) => <th key={t.id} className="ms-c" title={t.name}>T-{i + 1}</th>)}
            <th className="ms-c">Obtained</th>
            <th className="ms-c">Total</th>
            <th className="ms-c">%</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="ms-roll">{r.roll_no}</td>
              <td className="ms-name">{titleCase(r.name)}</td>
              {r.marks.map((m, j) => <td key={j} className="ms-c">{m == null ? "" : num(m)}</td>)}
              <td className="ms-c"><b>{r.any ? num(r.got) : ""}</b></td>
              <td className="ms-c">{r.any ? num(r.out) : ""}</td>
              <td className="ms-c"><b>{r.pct != null ? r.pct + "%" : ""}</b></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={n + 5} className="ms-c">No students in this class.</td></tr>}
        </tbody>
      </table>
      <p className="ms-note">T-1 to T-{n}: {sh.tests.map((t, i) => `T-${i + 1} ${t.name}`).join(", ")}. Percentage counts only the tests in which the student has marks.</p>
    </section>
  );
}

const css = `
.ms-page { background: #fff; border: 1px solid #dfe5ec; border-radius: 10px; padding: 18px 22px; margin-top: 16px; color: #111; font-family: "Times New Roman", Times, serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.ms-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.ms-head img { height: 64px; width: 64px; }
.ms-head h1 { margin: 0; font-family: Arial, Helvetica, sans-serif; font-size: 2.4rem; font-weight: 800; letter-spacing: .01em; color: #2b2b2b; text-align: center; flex: 1; }
.ms-addr { margin: 0; text-align: center; font-family: Arial, Helvetica, sans-serif; font-size: .72rem; color: #444; }
.ms-title { margin: 6px 0 10px; text-align: center; font-size: 1.35rem; font-weight: 700; text-decoration: underline; }
.ms-meta { display: flex; gap: 28px; flex-wrap: wrap; font-size: 1.05rem; font-weight: 700; margin-bottom: 8px; }
.ms-meta b { display: inline-block; min-width: 150px; border-bottom: 1px solid #111; font-weight: 600; padding: 0 6px; }
.ms-table { width: 100%; border-collapse: collapse; table-layout: auto; font-size: .95rem; }
.ms-table th, .ms-table td { border: 1px solid #b9c0c8; padding: 5px 7px; }
.ms-plain th.ms-lab { text-align: right; font-weight: 700; background: #fff; padding-right: 22px; }
.ms-plain td { height: 26px; }
.ms-band th { background: #1d1d22; color: #fff; font-weight: 700; padding: 7px; }
.ms-band .ms-name { text-align: left; }
.ms-c { text-align: center; }
.ms-roll { width: 70px; text-align: center; white-space: nowrap; }
.ms-name { text-align: left; white-space: nowrap; min-width: 190px; }
.ms-table tbody td { height: 24px; }
.ms-note { margin: 6px 0 0; font-family: Arial, Helvetica, sans-serif; font-size: .68rem; color: #555; }
@media print {
  body * { visibility: hidden; }
  .ms-root, .ms-root * { visibility: visible; }
  .ms-root { position: absolute; left: 0; top: 0; width: 100%; }
  .ms-page { border: 0; border-radius: 0; margin: 0; padding: 0; break-after: page; page-break-after: always; }
  .ms-page:last-child { break-after: auto; page-break-after: auto; }
  .ms-table tr { break-inside: avoid; }
  .ms-table thead { display: table-header-group; }
}
`;
