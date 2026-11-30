'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  CheckCircle,
  Download,
  FileCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wand2,
  XCircle,
} from 'lucide-react'
import api from '@/lib/api'

type CheckStatus = 'pass' | 'warn' | 'fail'

interface Verdict {
  ready: boolean
  score: { base: number; tailored: number; achievable: number }
  checks: Array<{ id: string; label: string; status: CheckStatus; detail: string }>
}

interface Tailoring {
  id: string
  summary: { original: string; rewritten: string } | null
  bullets: Array<{ id: string; text: string; entry: string; rewritten: string }>
  dropped: string[]
  keywordsUsed: string[]
  missingSkills: string[]
  warnings: string[]
  judge: Verdict | null
  attempts: number
  model: string | null
  files: { resume: boolean; coverLetter: boolean }
  createdAt: string
}

type Doc = 'resume' | 'cover-letter'

const STATUS_ICON = {
  pass: <CheckCircle className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />,
  warn: <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />,
  fail: <XCircle className="h-3.5 w-3.5 text-red-400 shrink-0 mt-0.5" />,
}

export default function TailorPanel({ jobId }: { jobId: string }) {
  const [tailoring, setTailoring] = useState<Tailoring | null>(null)
  const [loadingCached, setLoadingCached] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [doc, setDoc] = useState<Doc>('resume')
  const [previews, setPreviews] = useState<Partial<Record<Doc, string>>>({})

  useEffect(() => {
    let cancelled = false
    setLoadingCached(true)
    api
      .get<{ tailoring: Tailoring | null }>(`/jobs/${jobId}/tailor`)
      .then((r) => !cancelled && setTailoring(r.tailoring))
      .catch(() => undefined)
      .finally(() => !cancelled && setLoadingCached(false))
    return () => {
      cancelled = true
    }
  }, [jobId])

  // Load PDF previews whenever a new tailoring arrives
  useEffect(() => {
    if (!tailoring) return
    let cancelled = false
    const urls: string[] = []
    const load = async (d: Doc, available: boolean) => {
      if (!available) return
      try {
        const { blob } = await api.download(`/jobs/${jobId}/tailor/files/${d}.pdf`)
        const url = URL.createObjectURL(blob)
        urls.push(url)
        if (!cancelled) setPreviews((p) => ({ ...p, [d]: url }))
      } catch {
        // preview is optional; downloads still work
      }
    }
    setPreviews({})
    load('resume', tailoring.files.resume)
    load('cover-letter', tailoring.files.coverLetter)
    return () => {
      cancelled = true
      urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [tailoring, jobId])

  // The local model takes a while; show that something is happening
  useEffect(() => {
    if (!generating) return
    setElapsed(0)
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [generating])

  const generate = async () => {
    setGenerating(true)
    setError(null)
    try {
      const r = await api.post<{ tailoring: Tailoring }>(`/jobs/${jobId}/tailor`)
      setTailoring(r.tailoring)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tailoring failed. Try again.')
    } finally {
      setGenerating(false)
    }
  }

  const download = useCallback(
    async (file: string) => {
      try {
        const { blob, filename } = await api.download(`/jobs/${jobId}/tailor/files/${file}`)
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename ?? file
        a.click()
        URL.revokeObjectURL(url)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Download failed')
      }
    },
    [jobId],
  )

  const judge = tailoring?.judge
  const needsTemplate = error?.includes('LaTeX resume')

  return (
    <div
      id="tailor"
      className="glass p-6 rounded-3xl border border-white/5 flex flex-col gap-5 scroll-mt-24"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 font-display flex items-center gap-1.5">
            <Wand2 className="h-4 w-4 text-primary" /> Tailor for this job
          </h3>
          <p className="text-xs text-slate-500 mt-1 max-w-xl">
            Rewrites your LaTeX resume and cover letter for this posting using only facts you wrote,
            compiles both to PDF, and runs an ATS-style judge before calling it ready.
          </p>
        </div>
        <button
          type="button"
          onClick={generate}
          disabled={generating || loadingCached}
          className="bg-primary hover:bg-primary/95 text-white font-bold px-5 py-2.5 rounded-xl text-sm flex items-center gap-2 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${generating ? 'animate-spin' : ''}`} />
          {generating ? `Working… ${elapsed}s` : tailoring ? 'Regenerate' : 'Tailor my application'}
        </button>
      </div>

      {generating && (
        <p className="text-xs text-slate-400">
          Writing, compiling and judging. With the local model this takes 1 to 3 minutes, a little
          longer if the judge sends it back for a second try.
        </p>
      )}

      {error && (
        <div className="p-3.5 rounded-2xl border border-destructive/20 bg-destructive/5 text-xs text-red-300">
          {error}{' '}
          {needsTemplate && (
            <Link href="/profile" className="underline font-semibold">
              Upload it on your profile.
            </Link>
          )}
        </div>
      )}

      {!tailoring && !generating && !loadingCached && !error && (
        <p className="text-xs text-slate-500 italic">Nothing generated for this job yet.</p>
      )}

      {tailoring && (
        <>
          {judge && (
            <div
              className={`rounded-2xl border p-4 flex flex-col gap-3 ${
                judge.ready
                  ? 'border-emerald-500/20 bg-emerald-500/5'
                  : 'border-amber-500/20 bg-amber-500/5'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`text-sm font-bold flex items-center gap-2 ${judge.ready ? 'text-emerald-300' : 'text-amber-300'}`}
                >
                  {judge.ready ? (
                    <ShieldCheck className="h-4 w-4" />
                  ) : (
                    <ShieldAlert className="h-4 w-4" />
                  )}
                  {judge.ready ? 'Ready to send' : 'Needs your review before sending'}
                </span>
                <span className="text-xs text-slate-300 font-mono">
                  Job match {judge.score.base} →{' '}
                  <strong className="text-white">{judge.score.tailored}</strong>
                  <span className="text-slate-500"> / best honest {judge.score.achievable}</span>
                </span>
              </div>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                {judge.checks.map((c) => (
                  <li key={c.id} className="text-xs text-slate-300 flex items-start gap-2">
                    {STATUS_ICON[c.status]}
                    <span>
                      <strong className="text-slate-100">{c.label}:</strong> {c.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {(
              [
                ['resume.pdf', 'Resume PDF', tailoring.files.resume],
                ['resume.tex', 'Resume .tex', tailoring.files.resume],
                ['cover-letter.pdf', 'Cover letter PDF', tailoring.files.coverLetter],
                ['cover-letter.tex', 'Cover letter .tex', tailoring.files.coverLetter],
              ] as const
            ).map(([file, label, available]) => (
              <button
                key={file}
                type="button"
                disabled={!available}
                onClick={() => download(file)}
                className="text-xs font-semibold text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-2 rounded-lg flex items-center gap-1.5 disabled:opacity-40"
              >
                {file.endsWith('.pdf') ? (
                  <Download className="h-3.5 w-3.5" />
                ) : (
                  <FileCode className="h-3.5 w-3.5" />
                )}
                {label}
              </button>
            ))}
          </div>

          {(tailoring.files.resume || tailoring.files.coverLetter) && (
            <div className="flex flex-col gap-2">
              <div className="flex gap-1">
                {(['resume', 'cover-letter'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDoc(d)}
                    className={`text-xs font-semibold px-3 py-1.5 rounded-lg border ${
                      doc === d
                        ? 'bg-primary/15 border-primary/30 text-white'
                        : 'border-white/10 text-slate-400'
                    }`}
                  >
                    {d === 'resume' ? 'Resume' : 'Cover letter'}
                  </button>
                ))}
              </div>
              {previews[doc] ? (
                <iframe
                  title={`${doc} preview`}
                  src={previews[doc]}
                  className="w-full h-[820px] rounded-xl border border-white/10 bg-white"
                />
              ) : (
                <p className="text-xs text-slate-500 italic">
                  {doc === 'cover-letter' && !tailoring.files.coverLetter
                    ? 'No cover letter was generated. Try regenerating.'
                    : 'Loading preview…'}
                </p>
              )}
            </div>
          )}

          {tailoring.warnings.length > 0 && (
            <div className="p-3.5 rounded-2xl border border-amber-500/20 bg-amber-500/5 flex flex-col gap-1.5">
              {tailoring.warnings.map((w) => (
                <p key={w} className="text-xs text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" /> {w}
                </p>
              ))}
            </div>
          )}

          {tailoring.missingSkills.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-red-300 flex items-center gap-1 mr-1">
                <ShieldAlert className="h-3.5 w-3.5" /> Never claimed (you don&apos;t have them):
              </span>
              {tailoring.missingSkills.map((s) => (
                <span
                  key={s}
                  className="text-[10px] font-bold text-red-300 bg-destructive/10 border border-destructive/20 px-2 py-0.5 rounded-lg"
                >
                  {s}
                </span>
              ))}
            </div>
          )}

          <details className="bg-slate-900/40 border border-white/5 rounded-2xl p-4">
            <summary className="text-xs font-bold font-display text-white cursor-pointer">
              What changed ({tailoring.bullets.length} bullets rewritten
              {tailoring.summary ? ', summary rewritten' : ''}
              {tailoring.dropped.length ? `, ${tailoring.dropped.length} cut to fit one page` : ''})
            </summary>
            <div className="flex flex-col gap-3 mt-3">
              {tailoring.summary && (
                <Change
                  label="Summary"
                  now={tailoring.summary.rewritten}
                  was={tailoring.summary.original}
                />
              )}
              {tailoring.bullets.map((b) => (
                <Change key={b.id} label={b.entry} now={b.rewritten} was={b.text} />
              ))}
              {tailoring.dropped.map((d) => (
                <p key={d} className="text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-400">Cut to fit one page:</span> {d}
                </p>
              ))}
            </div>
          </details>

          <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500">
            <div className="flex flex-wrap items-center gap-1.5">
              {tailoring.keywordsUsed.length > 0 && <span>Keywords worked in:</span>}
              {tailoring.keywordsUsed.map((k) => (
                <span
                  key={k}
                  className="text-slate-300 bg-white/5 border border-white/10 px-2 py-0.5 rounded-lg"
                >
                  {k}
                </span>
              ))}
            </div>
            <span>
              {tailoring.model ? `${tailoring.model} · ` : ''}
              {tailoring.attempts > 1 ? `${tailoring.attempts} attempts · ` : ''}
              {new Date(tailoring.createdAt).toLocaleString()}
            </span>
          </div>
        </>
      )}
    </div>
  )
}

function Change({ label, now, was }: { label: string; now: string; was: string }) {
  return (
    <div className="border border-white/5 rounded-xl p-3 flex flex-col gap-1.5">
      <span className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">
        {label}
      </span>
      <p className="text-sm text-slate-100 leading-relaxed">{now}</p>
      <p className="text-[11px] text-slate-500 leading-relaxed">
        <span className="font-semibold">Was:</span> {was}
      </p>
    </div>
  )
}
