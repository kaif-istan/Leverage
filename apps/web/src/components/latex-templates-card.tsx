'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle, FileCode, Upload } from 'lucide-react'
import api from '@/lib/api'

type Kind = 'resume' | 'cover_letter'

interface TemplateMeta {
  kind: Kind
  filename: string | null
  updatedAt: string
}

interface SaveResult extends TemplateMeta {
  check: { summary: string; pages: number | null; warnings: string[] }
}

const KINDS: Array<{ kind: Kind; label: string; hint: string }> = [
  {
    kind: 'resume',
    label: 'Resume (.tex)',
    hint: "Jake's Resume style: \\resumeSubheading and \\resumeItem. Required for tailoring.",
  },
  {
    kind: 'cover_letter',
    label: 'Cover letter (.tex)',
    hint: 'Letter class with \\opening and \\closing. Optional: a matching default is used otherwise.',
  },
]

/** Upload the LaTeX resume and cover letter that every tailored version is built from. */
export default function LatexTemplatesCard() {
  const [saved, setSaved] = useState<Record<string, TemplateMeta>>({})
  const [results, setResults] = useState<Record<string, SaveResult>>({})
  const [busy, setBusy] = useState<Kind | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})

  useEffect(() => {
    api
      .get<TemplateMeta[]>('/templates')
      .then((rows) => setSaved(Object.fromEntries(rows.map((r) => [r.kind, r]))))
      .catch(() => undefined)
  }, [])

  const upload = async (kind: Kind, file: File | undefined) => {
    if (!file) return
    setBusy(kind)
    setError(null)
    try {
      const source = await file.text()
      const r = await api.put<SaveResult>(`/templates/${kind}`, { source, filename: file.name })
      setSaved((s) => ({ ...s, [kind]: r }))
      setResults((s) => ({ ...s, [kind]: r }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setBusy(null)
      const input = inputs.current[kind]
      if (input) input.value = ''
    }
  }

  return (
    <section className="glass-card rounded-2xl border border-white/5 p-6 flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-bold font-display text-white flex items-center gap-2">
          <FileCode className="h-5 w-5 text-primary" /> LaTeX templates
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          Tailored resumes and cover letters are written into these files and compiled to PDF, so
          they always look exactly like yours.
        </p>
      </div>

      {error && (
        <p className="text-xs text-red-300 border border-destructive/20 bg-destructive/5 rounded-xl p-3">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {KINDS.map(({ kind, label, hint }) => {
          const meta = saved[kind]
          const result = results[kind]
          return (
            <div
              key={kind}
              className="border border-white/5 bg-slate-900/40 rounded-xl p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-white">{label}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{hint}</p>
                </div>
                <input
                  ref={(el) => {
                    inputs.current[kind] = el
                  }}
                  type="file"
                  accept=".tex,text/x-tex"
                  className="hidden"
                  onChange={(e) => upload(kind, e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => inputs.current[kind]?.click()}
                  disabled={busy !== null}
                  className="shrink-0 text-xs font-semibold text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-1.5 rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {busy === kind ? 'Checking…' : meta ? 'Replace' : 'Upload'}
                </button>
              </div>

              {meta ? (
                <p className="text-xs text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle className="h-3.5 w-3.5" />
                  {meta.filename ?? 'Saved'} · updated{' '}
                  {new Date(meta.updatedAt).toLocaleDateString()}
                </p>
              ) : (
                <p className="text-xs text-slate-500 italic">Not uploaded yet</p>
              )}

              {result && (
                <div className="text-[11px] text-slate-400 flex flex-col gap-1">
                  <span>
                    Understood: {result.check.summary}
                    {result.check.pages !== null
                      ? ` · compiles to ${result.check.pages} page(s)`
                      : ''}
                  </span>
                  {result.check.warnings.map((w) => (
                    <span key={w} className="text-amber-300 flex items-start gap-1">
                      <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" /> {w}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
