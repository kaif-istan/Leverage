/**
 * Midpoint of a job's posted salary range. With only one bound posted
 * ("up to 30L" or "from 20L"), that bound is the best estimate — averaging
 * it with 0 would halve it. Returns null when no salary is posted.
 */
export function salaryMidpoint(job: {
  salaryMin?: number | null
  salaryMax?: number | null
}): number | null {
  const { salaryMin, salaryMax } = job
  if (salaryMin && salaryMax) return (salaryMin + salaryMax) / 2
  return salaryMin || salaryMax || null
}
