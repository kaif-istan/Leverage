'use client'

import { useCallback, useEffect, useState } from 'react'
import { Copy, Gauge, Plus, Ticket, Trash2 } from 'lucide-react'
import api from '@/lib/api'

interface UsageLine {
  used: number
  limit: number | null
  resetsAt: string | null
}

interface Usage {
  admin: boolean
  tailor: UsageLine
  resume_upload: UsageLine
}

interface Invite {
  code: string
  note: string | null
  createdAt: string
  usedAt: string | null
  usedBy: string | null
}

const LINES: Array<{ key: 'tailor' | 'resume_upload'; label: string }> = [
  { key: 'tailor', label: 'Tailorings' },
  { key: 'resume_upload', label: 'Resume uploads' },
]

function resetLabel(line: UsageLine): string {
  if (!line.resetsAt || line.limit === null || line.used < line.limit) return ''
  const t = new Date(line.resetsAt)
  return ` · next slot ${t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
}

/** Today's usage against the beta caps; for the admin, invite codes too. */
export default function BetaAccessCard() {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [invites, setInvites] = useState<Invite[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const loadInvites = useCallback(async () => {
    setInvites(await api.get<Invite[]>('/invites'))
  }, [])

  useEffect(() => {
    api
      .get<Usage>('/usage')
      .then((u) => {
        setUsage(u)
        if (u.admin) return loadInvites()
      })
      .catch(() => undefined)
  }, [loadInvites])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await loadInvites()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  const create = () =>
    run(async () => {
      await api.post('/invites', note.trim() ? { note: note.trim() } : {})
      setNote('')
    })

  const revoke = (code: string) => run(() => api.delete(`/invites/${code}`))

  const copy = async (code: string) => {
    await navigator.clipboard.writeText(code).catch(() => undefined)
    setCopied(code)
    setTimeout(() => setCopied(null), 1500)
  }

  if (!usage) return null

  return (
    <section className="glass-card rounded-2xl border border-white/5 p-6 flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-bold font-display text-white flex items-center gap-2">
          <Gauge className="h-5 w-5 text-primary" /> Beta usage
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          {usage.admin
            ? 'You are the admin: no daily caps apply to you.'
            : 'The beta shares one free AI quota, so each account has a daily allowance over a rolling 24 hours. Failed runs don’t count.'}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {LINES.map(({ key, label }) => {
          const line = usage[key]
          return (
            <div key={key} className="border border-white/5 bg-slate-900/40 rounded-xl p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                {label} · last 24h
              </p>
              <p className="text-sm text-white mt-1">
                {line.limit === null ? `${line.used} used` : `${line.used} of ${line.limit} used`}
                <span className="text-slate-500">{resetLabel(line)}</span>
              </p>
            </div>
          )
        })}
      </div>

      {usage.admin && (
        <div className="flex flex-col gap-3 border-t border-white/5 pt-4">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Ticket className="h-4 w-4 text-primary" /> Invite codes
          </h3>
          <div className="flex gap-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Who is it for? (optional)"
              maxLength={120}
              className="flex-1 bg-slate-900/60 border border-white/10 rounded-lg py-2 px-3 text-xs placeholder-slate-500 focus:outline-none focus:border-primary text-white"
            />
            <button
              type="button"
              onClick={create}
              disabled={busy}
              className="text-xs font-semibold text-white bg-primary hover:bg-primary/90 px-3 py-2 rounded-lg flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> New code
            </button>
          </div>

          {error && <p className="text-xs text-red-300">{error}</p>}

          {invites.length === 0 ? (
            <p className="text-xs text-slate-500 italic">No codes yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {invites.map((inv) => (
                <li
                  key={inv.code}
                  className="flex items-center justify-between gap-3 border border-white/5 bg-slate-900/40 rounded-lg px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-mono text-white tracking-widest">{inv.code}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {inv.note ? `${inv.note} · ` : ''}
                      {inv.usedAt ? `used by ${inv.usedBy ?? 'a deleted account'}` : 'unused'}
                    </p>
                  </div>
                  {!inv.usedAt && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => copy(inv.code)}
                        className="text-xs text-slate-300 hover:text-white px-2 py-1 rounded flex items-center gap-1"
                      >
                        <Copy className="h-3.5 w-3.5" /> {copied === inv.code ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={() => revoke(inv.code)}
                        disabled={busy}
                        aria-label={`Revoke ${inv.code}`}
                        className="text-slate-500 hover:text-red-300 p-1 rounded disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
