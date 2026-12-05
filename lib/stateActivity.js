const db = require('./db')
const ebird = require('./ebird')
const { addDays } = require('./seasonality')

/**
 * How busy each state's birders normally are: the checklists eBird got there on the same weekday a
 * year ago. The HQ desk uses it so a chase
 * is judged against its own state: 15 checklists for a bird in North Dakota (about 70 a day in
 * December) is a bigger stir than 15 in Texas (about 1,500). Kept for four weeks per state; a state
 * eBird can't answer for is just left out (its chases count as they are). The desk shares the app's
 * eBird key, so a morning looks up at most MAX_LOOKUPS new states and stops at the first sign of
 * throttling; the rest fill in on the mornings after.
 */
const TTL_DAYS = 28
// Gentle on eBird: its stats endpoint turns away bursts.
const PARALLEL = 3
// A year back is 364 days, so the weekday matches.
const SAMPLE_OFFSETS = [-364]
const MAX_LOOKUPS = 20

const ymd = (day) => day.split('-').map(Number)

/** One state's average daily checklists on the sample days, or null when eBird gave nothing. */
const fetchLevel = async (state, asOf, stats) => {
  const counts = []
  for (const offset of SAMPLE_OFFSETS) {
    const [y, m, d] = ymd(addDays(asOf, offset))
    try {
      const s = await stats(state, y, m, d)
      if (Number.isFinite(s?.numChecklists) && s.numChecklists > 0) counts.push(s.numChecklists)
    } catch (error) {
      // Throttled: the caller stops asking for this run. Any other failure just skips the day.
      if (error.upstream === 429) throw error
    }
  }
  return counts.length ? Math.round(counts.reduce((a, b) => a + b, 0) / counts.length) : null
}

/**
 * Each state's usual daily checklists, as a Map. From the cache when it's fresh, else from eBird
 * (and saved). Without the cache table (a migration not yet run), it just asks eBird each time.
 */
const stateActivity = async (states, { asOf, stats = ebird.regionStats } = {}) => {
  const wanted = [...new Set(states.filter(Boolean))]
  const levels = new Map()
  let cached = []
  try {
    cached = await db('state_activity').whereIn('state', wanted).where('fetched_at', '>', db.raw(`now() - interval '${TTL_DAYS} days'`)).select('state', 'checklists')
  } catch (error) { console.error('State activity cache unavailable:', error.message) }
  for (const row of cached) levels.set(row.state, row.checklists)
  const missing = wanted.filter((s) => !levels.has(s)).slice(0, MAX_LOOKUPS)
  for (let i = 0; i < missing.length; i += PARALLEL) {
    const batch = missing.slice(i, i + PARALLEL)
    const settled = await Promise.allSettled(batch.map((s) => fetchLevel(s, asOf, stats)))
    const found = settled.map((x) => (x.status === 'fulfilled' ? x.value : null))
    for (const [j, state] of batch.entries()) {
      if (found[j] === null) continue
      levels.set(state, found[j])
      try {
        await db('state_activity').insert({ state, checklists: found[j], fetched_at: db.fn.now() }).onConflict('state').merge()
      } catch { /* no cache table yet: fine */ }
    }
    if (settled.some((x) => x.status === 'rejected')) {
      console.error('State activity: eBird is throttling; the rest wait for another morning')
      break
    }
  }
  return levels
}

module.exports = { stateActivity, fetchLevel, SAMPLE_OFFSETS, TTL_DAYS, MAX_LOOKUPS }
