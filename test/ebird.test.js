const { test } = require('node:test')
const assert = require('node:assert/strict')
const ebird = require('../lib/ebird')
const { withFetch, jsonResponse } = require('./helpers')

test('identifier validation blocks anything that is not eBird-shaped', () => {
  assert.equal(ebird.assertRegion('US-GA-139'), 'US-GA-139')
  assert.throws(() => ebird.assertRegion('../etc'), /Invalid region/)
  assert.equal(ebird.assertSpecies('cangoo'), 'cangoo')
  assert.throws(() => ebird.assertSpecies('DROP TABLE'), /Invalid species/)
  assert.equal(ebird.assertState('ga'), 'ga')
  assert.equal(ebird.assertState('JAL'), 'JAL', 'Mexican states are three letters')
  assert.throws(() => ebird.assertState('GAAA'), /Invalid state/)
  assert.throws(() => ebird.assertState('G'), /Invalid state/)
})

test('requests carry the API key and encode parameters', async () => {
  process.env.EBIRD_API_KEY = 'k123'
  let seen
  await withFetch((url, init) => { seen = { url, init }; return jsonResponse(['cangoo']) }, async () => {
    const codes = await ebird.speciesList('US-GA-139')
    assert.deepEqual(codes, ['cangoo'])
  })
  assert.equal(seen.url, 'https://api.ebird.org/v2/product/spplist/US-GA-139')
  assert.equal(seen.init.headers['X-eBirdApiToken'], 'k123')

  await withFetch((url) => { seen = { url }; return jsonResponse([]) }, () => ebird.notableObservations('US-GA-139', 7))
  // The full feed: review status, media and observer, the evidence behind each report.
  assert.equal(seen.url, 'https://api.ebird.org/v2/data/obs/US-GA-139/recent/notable?back=7&detail=full')

  // A bird's page asks for reports still awaiting review too, which eBird leaves out by default.
  await withFetch((url) => { seen = { url }; return jsonResponse([]) }, () => ebird.speciesObservations('US-GA-139', 'paibun', 30, { detail: 'full', provisional: true }))
  assert.equal(seen.url, 'https://api.ebird.org/v2/data/obs/US-GA-139/recent/paibun?back=30&detail=full&includeProvisional=true')
})

test('a bird\'s sightings carry evidence only where eBird flagged them, and no observer names', async () => {
  const api = require('../api/ebird/[resource]')
  const { fakeReq, fakeRes } = require('./helpers')
  const original = ebird.speciesObservations
  const originalNotable = ebird.notableObservations
  // The county's notable feed has every report: earlier, confirmed ones by other birders at the spot of S2.
  ebird.notableObservations = async () => [
    { speciesCode: 'paibun', subId: 'S2', locId: 'L2', lat: 33.1, lng: -84.9, obsValid: false, obsReviewed: false, hasRichMedia: true, userDisplayName: 'Bo' },
    { speciesCode: 'paibun', subId: 'S0', locId: 'L2', lat: 33.1, lng: -84.9, obsValid: true, obsReviewed: true, userDisplayName: 'Di' },
    { speciesCode: 'paibun', subId: 'S9', locId: 'L2', lat: 33.1, lng: -84.9, obsValid: true, obsReviewed: true, userDisplayName: 'Ed' },
    { speciesCode: 'cangoo', subId: 'S8', locId: 'L2', lat: 33.1, lng: -84.9, obsValid: true, obsReviewed: true, userDisplayName: 'Fy' }
  ]
  ebird.speciesObservations = async () => [
    { speciesCode: 'paibun', subId: 'S1', locId: 'L1', lat: 34.2, lng: -83.9, obsValid: true, obsReviewed: false, userDisplayName: 'Ann', obsDt: '2026-10-30 08:00' },
    { speciesCode: 'paibun', subId: 'S2', locId: 'L2', lat: 33.1, lng: -84.9, obsValid: false, obsReviewed: false, hasRichMedia: true, userDisplayName: 'Bo', obsDt: '2026-10-31 08:00' },
    { speciesCode: 'paibun', subId: 'S3', locId: 'L3', lat: 32.1, lng: -85.9, obsValid: true, obsReviewed: true, userDisplayName: 'Cy', obsDt: '2026-10-29 08:00' }
  ]
  try {
    const res = fakeRes()
    await api(fakeReq({ query: { resource: 'species-observations', region: 'US-GA-139', code: 'paibun' } }), res)
    const [ordinary, pending, confirmed] = res.body
    assert.equal(ordinary.evidence, undefined, 'an ordinary report is never called unconfirmed')
    // The latest report there is unreviewed, but the bird at that spot was confirmed by others before it.
    assert.deepEqual(pending.evidence, { confirmed: true, media: 'photo', birders: 3 })
    assert.equal(confirmed.evidence.confirmed, true)
    assert.ok(res.body.every((o) => !('userDisplayName' in o)), 'observer names stay on the server')
  } finally { ebird.speciesObservations = original; ebird.notableObservations = originalNotable }
})

test('a report only the notable feed has, like an unreviewed one at a private place, is still on the bird\'s page', async () => {
  const api = require('../api/ebird/[resource]')
  const { fakeReq, fakeRes } = require('./helpers')
  const original = ebird.speciesObservations
  const originalNotable = ebird.notableObservations
  ebird.notableObservations = async () => [
    { speciesCode: 'bkchum', subId: 'S7', locId: 'L9', locName: 'Yard', lat: 34.2, lng: -84.1, obsDt: '2026-11-28 17:21', obsValid: false, obsReviewed: false, locationPrivate: true, userDisplayName: 'Al' },
    { speciesCode: 'bkchum', subId: 'S6', locId: 'L9', locName: 'Yard', lat: 34.2, lng: -84.1, obsDt: '2026-11-20 09:00', obsValid: false, obsReviewed: false, locationPrivate: true, userDisplayName: 'Al' },
    { speciesCode: 'bkchum', subId: 'S5', locId: 'L1', lat: 34.0, lng: -84.0, obsDt: '2026-11-10 09:00', obsValid: true, obsReviewed: true, userDisplayName: 'Bea' },
    { speciesCode: 'cangoo', subId: 'S4', locId: 'L8', lat: 34.0, lng: -84.0, obsDt: '2026-11-28 18:00', obsValid: true, obsReviewed: true }
  ]
  ebird.speciesObservations = async () => [
    { speciesCode: 'bkchum', subId: 'S3', locId: 'L1', lat: 34.0, lng: -84.0, obsDt: '2026-11-25 08:00', obsValid: true, obsReviewed: false }
  ]
  try {
    const res = fakeRes()
    await api(fakeReq({ query: { resource: 'species-observations', region: 'US-GA-117', code: 'bkchum' } }), res)
    // Newest first; only the newest report at the place the feed lacked; a place it has keeps its own row.
    assert.deepEqual(res.body.map((o) => o.subId), ['S7', 'S3'])
    assert.equal(res.body[0].evidence.confirmed, false, 'an unreviewed report says so')
    assert.ok(res.body.every((o) => !('userDisplayName' in o)), 'observer names stay on the server')
  } finally { ebird.speciesObservations = original; ebird.notableObservations = originalNotable }
})

test('a failing eBird call becomes a 502, not a crash', async () => {
  const quiet = console.error
  console.error = () => {}
  try {
    await withFetch(() => new Response('nope', { status: 500 }), async () => {
      await assert.rejects(ebird.speciesList('US-GA-139'), (error) => error.status === 502)
    })
  } finally { console.error = quiet }
})

test('the upstream status survives the 502 wrapper', async () => {
  const quiet = console.error
  console.error = () => {}
  try {
    await withFetch(() => new Response('slow down', { status: 429 }), async () => {
      await assert.rejects(ebird.historicObservations('US-GA-139', '2026-10-13'), (error) => error.status === 503 && error.upstream === 429 && /eBird is busy/.test(error.message))
    })
  } finally {
    console.error = quiet
  }
})

test('a throttled eBird call is retried once after a breath', async () => {
  const { withFetch, jsonResponse } = require('./helpers')
  const ebird = require('../lib/ebird')
  let calls = 0
  const data = await withFetch(() => { calls += 1; return calls === 1 ? new Response('slow down', { status: 429 }) : jsonResponse([{ speciesCode: 'cangoo' }]) }, () => ebird.recentObservations('US-GA-139'))
  assert.equal(calls, 2)
  assert.deepEqual(data, [{ speciesCode: 'cangoo' }])
  calls = 0
  await assert.rejects(withFetch(() => { calls += 1; return new Response('slow down', { status: 429 }) }, () => ebird.recentObservations('US-GA-139')), (error) => error.status === 503 && error.upstream === 429 && /eBird is busy/.test(error.message))
  assert.equal(calls, 2)
})

test('a full national notable answer is asked again state by state, so the oldest reports aren\'t cut', async () => {
  process.env.EBIRD_API_KEY = 'k123'
  const urls = []
  const capped = Array.from({ length: 10_000 }, (_, i) => ({ speciesCode: 'x', subId: `S${i}` }))
  await withFetch((url) => {
    urls.push(url)
    if (url.includes('/data/obs/US/recent/notable')) return jsonResponse(capped)
    if (url.includes('/ref/region/list/subnational1/US')) return jsonResponse([{ code: 'US-TX', name: 'Texas' }, { code: 'US-GA', name: 'Georgia' }])
    if (url.includes('/data/obs/US-TX/recent/notable')) return jsonResponse([{ speciesCode: 'motowl', subId: 'S407364127' }])
    if (url.includes('/data/obs/US-GA/recent/notable')) return jsonResponse([{ speciesCode: 'paibun', subId: 'S1' }])
    return jsonResponse([])
  }, async () => {
    const all = await ebird.countryNotable('US', 2)
    assert.deepEqual(all.map((o) => o.speciesCode).sort(), ['motowl', 'paibun'], 'the state answers replace the capped one')
  })
  assert.ok(urls.some((u) => u.includes('/data/obs/US-TX/recent/notable?back=2&detail=full')))
  // An answer under the cap is used as it is: one call.
  urls.length = 0
  await withFetch((url) => { urls.push(url); return jsonResponse([{ speciesCode: 'y' }]) }, () => ebird.countryNotable('CA', 1))
  assert.equal(urls.length, 1)
})


test('an eBird call given a time limit gives up when the answer never comes', async () => {
  const { withFetch, jsonResponse } = require('./helpers')
  const ebird = require('../lib/ebird')
  const quiet = console.error
  console.error = () => {}
  try {
    // Hangs until aborted, as eBird does for most of a minute in the small hours.
    const hang = (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
    const started = Date.now()
    await assert.rejects(withFetch(hang, () => ebird.recentChecklists('US-GA-139', 200, { timeoutMs: 50 })), (error) => error.status === 504 && error.upstream === 'timeout')
    assert.ok(Date.now() - started < 2000)
    await assert.rejects(withFetch(hang, () => ebird.checklistView('S1', { timeoutMs: 50 })), (error) => error.upstream === 'timeout')
    // Without a limit nothing is aborted, and an answer in time comes through as before.
    let signalled = null
    const data = await withFetch((_url, init) => { signalled = Boolean(init.signal); return jsonResponse([{ subId: 'S1' }]) }, () => ebird.recentChecklists('US-GA-139'))
    assert.equal(signalled, false)
    assert.deepEqual(data, [{ subId: 'S1' }])
    assert.deepEqual(await withFetch(() => jsonResponse({ subId: 'S1' }), () => ebird.checklistView('S1', { timeoutMs: 1000 })), { subId: 'S1' })
  } finally {
    console.error = quiet
  }
})
