'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  Briefcase,
  CheckCircle2,
  FileText,
  GraduationCap,
  Loader2,
  Plus,
  Save,
  Upload,
  X,
  Zap,
} from 'lucide-react'
import api from '@/lib/api'
import LatexTemplatesCard from '@/components/latex-templates-card'
import BetaAccessCard from '@/components/beta-access-card'

interface WorkHistoryItem {
  company: string
  title: string
  location: string | null
  startDate: string | null
  endDate: string | null
  isCurrent: boolean
  highlights: string[]
}

interface EducationItem {
  institution: string
  degree: string | null
  field: string | null
  startYear: number | null
  endYear: number | null
}

interface Profile {
  name: string
  email: string
  location: string | null
  summary: string | null
  totalYoe: number | null
  skills: string[]
  technologies: string[]
  targetRoles: string[]
  workHistory: WorkHistoryItem[]
  education: EducationItem[]
  salaryMin: number | null
  remotePreference: 'remote' | 'hybrid' | 'onsite' | 'any'
  updatedAt: string
}

interface ResumeRow {
  id: string
  filename: string
  fileSize: number
  isActive: boolean
  createdAt: string
}

const UPLOAD_STEPS = [
  'Extracting raw text…',
  'Structuring profile via AI…',
  'Normalizing skills & embedding…',
]

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [draft, setDraft] = useState<Profile | null>(null)
  const [resumes, setResumes] = useState<ResumeRow[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [uploadStep, setUploadStep] = useState(0)
  const [saving, setSaving] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [newSkill, setNewSkill] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [p, r] = await Promise.allSettled([
        api.get<Profile>('/profile'),
        api.get<ResumeRow[]>('/resumes'),
      ])
      if (p.status === 'fulfilled') {
        setProfile(p.value)
        setDraft(p.value)
      }
      if (r.status === 'fulfilled') setResumes(r.value)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setNotice(null)
    if (file.type !== 'application/pdf') {
      setError('Please upload a PDF resume.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Resume must be under 5 MB.')
      return
    }

    setUploading(true)
    setUploadStep(0)
    // The API does all steps in one request; advance the label so the wait feels honest.
    const timer = setInterval(
      () => setUploadStep((s) => Math.min(s + 1, UPLOAD_STEPS.length - 1)),
      2500,
    )
    try {
      const form = new FormData()
      form.append('file', file)
      await api.upload('/resumes/upload', form)
      setNotice('Resume parsed. Re-scoring all jobs against your new profile in the background.')
      await load()
    } catch (err: any) {
      setError(err.message || 'Upload failed')
    } finally {
      clearInterval(timer)
      setUploading(false)
    }
  }

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const res = await api.patch<{ profile: Profile }>('/profile', {
        name: draft.name,
        location: draft.location ?? '',
        summary: draft.summary ?? '',
        ...(draft.totalYoe !== null ? { totalYoe: Number(draft.totalYoe) } : {}),
        skills: draft.skills,
        targetRoles: draft.targetRoles,
        remotePreference: draft.remotePreference,
        ...(draft.salaryMin ? { salaryMin: Math.round(Number(draft.salaryMin)) } : {}),
      })
      setProfile(res.profile)
      setDraft(res.profile)
      setNotice('Saved. Re-scoring jobs in the background.')
    } catch (err: any) {
      setError(err.message || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const update = <K extends keyof Profile>(key: K, value: Profile[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d))

  const addSkill = () => {
    const s = newSkill.trim()
    if (!draft || !s) return
    if (!draft.skills.some((x) => x.toLowerCase() === s.toLowerCase())) {
      update('skills', [...draft.skills, s])
    }
    setNewSkill('')
  }

  const dirty = JSON.stringify(profile) !== JSON.stringify(draft)

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col relative overflow-hidden">
      <div className="absolute top-0 right-1/4 w-[500px] h-[500px] bg-primary/5 rounded-full blur-[150px] pointer-events-none" />

      <header className="sticky top-0 z-50 glass border-b border-white/5 py-4 px-6 md:px-12 flex justify-between items-center">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="bg-primary/20 p-2.5 rounded-xl border border-primary/30 flex items-center justify-center"
          >
            <Zap className="h-5 w-5 text-primary" />
          </Link>
          <span className="text-lg font-bold tracking-tight font-display bg-clip-text text-transparent bg-gradient-to-r from-white to-slate-400">
            AI JOB HUNTER
          </span>
        </div>
        <Link
          href="/jobs"
          className="text-slate-400 hover:text-white transition-colors text-sm font-medium flex items-center gap-1"
        >
          <ArrowLeft className="h-4 w-4" /> Back to jobs
        </Link>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 md:px-12 py-10 flex flex-col gap-8">
        <div>
          <h1 className="text-3xl font-bold font-display text-white">Your Profile</h1>
          <p className="text-slate-400 mt-1 text-sm">
            Every job is scored against this. Upload your resume, then correct anything the parser
            got wrong.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" /> {notice}
          </div>
        )}

        {/* Upload */}
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            if (!uploading) handleFile(e.dataTransfer.files[0])
          }}
          onClick={() => !uploading && fileInput.current?.click()}
          className={`glass-card rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer transition-colors ${
            dragOver ? 'border-primary bg-primary/5' : 'border-white/10'
          }`}
        >
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf"
            className="hidden"
            onChange={(e) => {
              handleFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          {uploading ? (
            <div className="flex flex-col items-center gap-3">
              <Loader2 className="h-8 w-8 text-primary animate-spin" />
              <p className="text-white font-medium">{UPLOAD_STEPS[uploadStep]}</p>
              <p className="text-xs text-slate-500">
                Step {uploadStep + 1} of {UPLOAD_STEPS.length}
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <Upload className="h-8 w-8 text-primary" />
              <p className="text-white font-medium">
                {profile ? 'Upload a new resume' : 'Upload your resume to get started'}
              </p>
              <p className="text-xs text-slate-500">PDF only, up to 5 MB. Drag & drop or click.</p>
            </div>
          )}
        </div>

        {loading && !profile && (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 text-slate-500 animate-spin" />
          </div>
        )}

        {draft && (
          <>
            {/* Editable basics */}
            <section className="glass-card rounded-2xl border border-white/5 p-6 flex flex-col gap-5">
              <div className="flex justify-between items-center">
                <h2 className="text-lg font-bold font-display text-white">Basics & targets</h2>
                <button
                  onClick={save}
                  disabled={!dirty || saving}
                  className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Save changes
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label="Name">
                  <input
                    className={inputCls}
                    value={draft.name}
                    onChange={(e) => update('name', e.target.value)}
                  />
                </Field>
                <Field label="Location">
                  <input
                    className={inputCls}
                    value={draft.location ?? ''}
                    onChange={(e) => update('location', e.target.value)}
                  />
                </Field>
                <Field label="Years of experience">
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    className={inputCls}
                    value={draft.totalYoe ?? ''}
                    onChange={(e) =>
                      update('totalYoe', e.target.value === '' ? null : Number(e.target.value))
                    }
                  />
                </Field>
                <Field label="Remote preference">
                  <select
                    className={inputCls}
                    value={draft.remotePreference}
                    onChange={(e) =>
                      update('remotePreference', e.target.value as Profile['remotePreference'])
                    }
                  >
                    <option value="any">Any</option>
                    <option value="remote">Remote</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="onsite">Onsite</option>
                  </select>
                </Field>
                <Field label="Minimum salary (annual)">
                  <input
                    type="number"
                    min={0}
                    className={inputCls}
                    value={draft.salaryMin ?? ''}
                    onChange={(e) =>
                      update('salaryMin', e.target.value === '' ? null : Number(e.target.value))
                    }
                  />
                </Field>
                <Field label="Target roles (comma separated)">
                  <input
                    className={inputCls}
                    value={draft.targetRoles.join(', ')}
                    onChange={(e) =>
                      update(
                        'targetRoles',
                        e.target.value.split(',').map((s) => s.trimStart()),
                      )
                    }
                    onBlur={() =>
                      update('targetRoles', draft.targetRoles.map((s) => s.trim()).filter(Boolean))
                    }
                  />
                </Field>
              </div>

              <Field label="Summary">
                <textarea
                  rows={3}
                  className={inputCls}
                  value={draft.summary ?? ''}
                  onChange={(e) => update('summary', e.target.value)}
                />
              </Field>

              <Field label={`Skills (${draft.skills.length})`}>
                <div className="flex flex-wrap gap-2">
                  {draft.skills.map((skill) => (
                    <span
                      key={skill}
                      className="flex items-center gap-1 rounded-lg border border-primary/20 bg-primary/10 px-2.5 py-1 text-xs text-primary"
                    >
                      {skill}
                      <button
                        aria-label={`Remove ${skill}`}
                        onClick={() =>
                          update(
                            'skills',
                            draft.skills.filter((s) => s !== skill),
                          )
                        }
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  <span className="flex items-center gap-1">
                    <input
                      className="w-36 rounded-lg border border-white/10 bg-slate-900 px-2.5 py-1 text-xs text-white"
                      placeholder="Add skill"
                      value={newSkill}
                      onChange={(e) => setNewSkill(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addSkill()}
                    />
                    <button
                      onClick={addSkill}
                      aria-label="Add skill"
                      className="text-slate-400 hover:text-white"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </span>
                </div>
              </Field>
            </section>

            {/* Parsed, read-only */}
            <section className="glass-card rounded-2xl border border-white/5 p-6 flex flex-col gap-4">
              <h2 className="text-lg font-bold font-display text-white flex items-center gap-2">
                <Briefcase className="h-5 w-5 text-primary" /> Experience
              </h2>
              {draft.workHistory.length === 0 && (
                <p className="text-sm text-slate-500">None found.</p>
              )}
              {draft.workHistory.map((w, i) => (
                <div key={i} className="border-l-2 border-primary/30 pl-4">
                  <p className="text-white font-semibold">
                    {w.title} <span className="text-slate-400 font-normal">· {w.company}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {w.startDate ?? '?'} – {w.isCurrent ? 'Present' : (w.endDate ?? '?')}
                    {w.location ? ` · ${w.location}` : ''}
                  </p>
                  <ul className="mt-2 list-disc pl-4 text-sm text-slate-300 space-y-1">
                    {w.highlights.map((h, j) => (
                      <li key={j}>{h}</li>
                    ))}
                  </ul>
                </div>
              ))}

              <h2 className="text-lg font-bold font-display text-white flex items-center gap-2 mt-4">
                <GraduationCap className="h-5 w-5 text-primary" /> Education
              </h2>
              {draft.education.map((e, i) => (
                <p key={i} className="text-sm text-slate-300">
                  <span className="text-white">{e.institution}</span>
                  {e.degree ? ` · ${e.degree}` : ''}
                  {e.field ? ` in ${e.field}` : ''}
                  {e.endYear ? ` (${e.endYear})` : ''}
                </p>
              ))}
            </section>
          </>
        )}

        <LatexTemplatesCard />

        <BetaAccessCard />

        {resumes.length > 0 && (
          <section className="glass-card rounded-2xl border border-white/5 p-6">
            <h2 className="text-lg font-bold font-display text-white mb-3">Upload history</h2>
            <ul className="divide-y divide-white/5">
              {resumes.map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2 text-sm">
                  <span className="flex items-center gap-2 text-slate-300">
                    <FileText className="h-4 w-4 text-slate-500" /> {r.filename}
                  </span>
                  <span className="flex items-center gap-3 text-xs text-slate-500">
                    {new Date(r.createdAt).toLocaleDateString()}
                    {r.isActive && (
                      <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                        Active
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  )
}

const inputCls =
  'w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white focus:border-primary focus:outline-none'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  )
}
