const { test } = require('node:test')
const assert = require('node:assert/strict')
const { pickRarities, spreadStates, draftPost, isWholeSpecies, checkStillThere, stillLine, STATE_FATIGUE } = require('../lib/hqDesk')

const rec = (over) => ({ speciesCode: 'anhing', comName: 'Anhinga', sciName: 'Anhinga anhinga', subnational1Code: 'US-NJ', subnational1Name: 'New Jersey', subnational2Name: 'Burlington', locId: 'L1', locName: 'Laurel Acres Park', lat: 39.9, lng: -74.9, obsDt: '2026-10-27 08:00', subId: 'S1', userDisplayName: 'A', obsValid: true, obsReviewed: true, locationPrivate: false, ...over })

test('a chased, confirmed bird notable in one state outranks a lone report and an irruption', () => {
  const records = [
    ...Array.from({ length: 12 }, (_, i) => rec({ subId: `S${i}`, userDisplayName: `Birder ${i}`, obsDt: `2026-10-27 0${i % 9}:00` })),
    // An irruption: the same finch notable in ten states, chased in one.
    ...Array.from({ length: 10 }, (_, i) => rec({ speciesCode: 'pinsis', comName: 'Pine Siskin', subnational1Code: `US-S${i}`, subnational1Name: `State ${i}`, subId: `P${i}` })),
    ...Array.from({ length: 11 }, (_, i) => rec({ speciesCode: 'pinsis', comName: 'Pine Siskin', subnational1Code: 'US-MD', subnational1Name: 'Maryland', subId: `M${i}`, userDisplayName: `B${i}` })),
    // One unreviewed report: not enough to pitch.
    rec({ speciesCode: 'ruff', comName: 'Ruff', subnational1Code: 'US-ME', subnational1Name: 'Maine', subId: 'R1', obsReviewed: false }),
    // Only ever seen in someone's yard: counted, but never posted.
    rec({ speciesCode: 'paibun', comName: 'Painted Bunting', subnational1Code: 'US-OH', subnational1Name: 'Ohio', subId: 'Y1', locationPrivate: true }),
    rec({ speciesCode: 'paibun', comName: 'Painted Bunting', subnational1Code: 'US-OH', subnational1Name: 'Ohio', subId: 'Y2', locationPrivate: true }),
    // Forms and hybrids are left to the experts.
    rec({ speciesCode: 'x1', comName: 'Mallard x American Black Duck (hybrid)', subId: 'H1' }), rec({ speciesCode: 'x1', comName: 'Mallard x American Black Duck (hybrid)', subId: 'H2' })
  ]
  const picks = pickRarities(records)
  assert.deepEqual(picks.map((p) => p.comName), ['Anhinga', 'Pine Siskin'])
  assert.equal(picks[0].checklists, 12)
  assert.equal(picks[0].observers, 12)
  assert.equal(picks[0].place.locName, 'Laurel Acres Park')
  assert.ok(picks[0].score > picks[1].score + 4)
})

test('drafts fit a post, say how solid the report is, and carry the link', () => {
  const [pick] = pickRarities(Array.from({ length: 5 }, (_, i) => rec({ subId: `S${i}`, userDisplayName: `B${i}` })))
  const text = draftPost(pick, 'https://bird-alert.vercel.app/share/s/AbCdEfGhJk', '2026-10-27')
  assert.ok(text.length <= 280)
  assert.match(text, /^🚨 Anhinga in New Jersey\n📍 Laurel Acres Park, Burlington Co\.\n🗓 reported today · 5 checklists, confirmed\nhttps:\/\/bird-alert.vercel.app\/share\/s\/AbCdEfGhJk\nvia eBird/)
  const [dashed] = pickRarities(Array.from({ length: 3 }, (_, i) => rec({ subId: `D${i}`, locName: 'Fiesta Island--dog run' })))
  assert.match(draftPost(dashed, 'x', '2026-10-27'), /📍 Fiesta Island – dog run, Burlington Co\./)
  assert.equal(isWholeSpecies('Brant (Pale-bellied)'), false)
  assert.equal(isWholeSpecies('Greater/Lesser Yellowlegs'), false)
  assert.equal(isWholeSpecies('Ruff'), true)
})

test('a post says the bird is still being seen, only when the checklists since say so', () => {
  const [pick] = pickRarities(Array.from({ length: 5 }, (_, i) => rec({ subId: `S${i}`, userDisplayName: `B${i}` })))
  const url = 'https://bird-alert.vercel.app/share/s/AbCdEfGhJk'
  assert.match(draftPost({ ...pick, still: { checkedSince: 6, foundSince: 6, missesSince: 0 } }, url, '2026-10-27'), /👀 still there: on all 6 checklists since\n/)
  assert.match(draftPost({ ...pick, still: { checkedSince: 6, foundSince: 5, missesSince: 1 } }, url, '2026-10-27'), /👀 on 5 of 6 checklists since\n/)
  assert.equal(stillLine({ checkedSince: 3, foundSince: 0, missesSince: 3 }), null, 'misses only: say nothing rather than "0 of 3"')
  assert.equal(stillLine({ checkedSince: 0, foundSince: 0, missesSince: 0 }), null)
  assert.ok(!draftPost(pick, url, '2026-10-27').includes('👀'), 'unchecked: no line')
  // A long name and place still fit: hashtags go before the "still there" line does.
  const long = { ...pick, comName: 'Northern Rough-winged Swallow x Bank Swallow', place: { ...pick.place, locName: 'A'.repeat(150) }, still: { checkedSince: 2, foundSince: 2, missesSince: 0 } }
  const text = draftPost(long, url, '2026-10-27')
  assert.ok(text.length <= 280)
  assert.ok(text.includes(url))
})

test('still-there checks run in rank order and stop when the time is up, leaving the rest unchecked', async () => {
  const candidates = ['a', 'b', 'c', 'd', 'e', 'f'].map((code) => ({ speciesCode: code, place: { locId: 'L1' } }))
  const asked = []
  const slow = async ({ code, maxLooks }) => { asked.push([code, maxLooks]); await new Promise((r) => setTimeout(r, 30)); return { verdict: code === 'b' ? 'gone' : 'likely' } }
  const out = await checkStillThere(candidates, { check: slow, budgetMs: 10 })
  assert.deepEqual(asked.map((a) => a[0]), ['a', 'b', 'c', 'd'], 'four at a time, then the budget is spent')
  assert.equal(asked[0][1], 4)
  assert.deepEqual(out.map((p) => p.still?.verdict ?? null), ['likely', 'gone', 'likely', 'likely', null, null])
  const failing = await checkStillThere(candidates.slice(0, 1), { check: async () => { throw new Error('eBird down') } })
  assert.equal(failing[0].still, null, 'a failed check keeps the bird in')
})

test('ABA Checklist codes rank a rarity for the whole ABA Area above a local oddity, and drafts name them', () => {
  const { parseChecklist } = require('../lib/abaCodes')
  // The CSV's shape: family header rows, then "",English,French,Scientific,Alpha,Code.
  const codes = parseChecklist([
    ['Ducks, Geese, and Swans (Anatidae)', '', '', '', '', ''],
    ['', 'Ruff', 'Combattant varié', 'Calidris pugnax', 'RUFF', '3'],
    ['', 'Anhinga', "Anhinga d'Amérique", 'Anhinga anhinga', 'ANHI', '1'],
    ['', "Erckel's Spurfowl (Francolin)", '', 'Pternistis erckelii', 'ERSP', '2'],
    ['', 'Labrador Duck (extinct, 1858)', '', 'Camptorhynchus labradorius', 'LADU', '6']
  ])
  assert.deepEqual(codes.map((c) => [c.comName, c.code]), [['Ruff', 3], ['Anhinga', 1], ["Erckel's Spurfowl", 2], ['Labrador Duck', 6]])
  const bySci = new Map(codes.map((c) => [c.sciName, c.code]))
  const records = [
    ...Array.from({ length: 6 }, (_, i) => rec({ subId: `A${i}`, userDisplayName: `B${i}` })),
    ...Array.from({ length: 3 }, (_, i) => rec({ speciesCode: 'ruff', comName: 'Ruff', sciName: 'Calidris pugnax', subnational1Code: 'US-ME', subnational1Name: 'Maine', locId: 'L9', locName: 'Sebasticook Lake', subId: `R${i}`, userDisplayName: `M${i}` }))
  ]
  const without = pickRarities(records)
  assert.equal(without[0].comName, 'Anhinga', 'by the chase alone, the busier Anhinga leads')
  const withCodes = pickRarities(records, { codeOf: (g) => bySci.get(g.sciName) ?? null })
  assert.deepEqual(withCodes.map((p) => [p.comName, p.aba]), [['Ruff', 3], ['Anhinga', 1]])
  assert.match(draftPost(withCodes[0], 'https://x.example/s', '2026-10-27'), /^🚨 Ruff in Maine · ABA Code 3\n/)
  assert.match(draftPost(withCodes[1], 'https://x.example/s', '2026-10-27'), /^🚨 Anhinga in New Jersey\n/, 'codes 1-2 are not shown')
})

test('the headliners lead: a quiet Code 3 outranks Code 1 county oddities with a modest chase, not a bird a whole state is chasing', () => {
  // The late-October mix: county oddities with five confirmed checklists each, and Code 3s on two
  // unreviewed checklists apiece.
  const bird = (speciesCode, comName, sciName, state, n, over = {}) => Array.from({ length: n }, (_, i) => rec({ speciesCode, comName, sciName, subnational1Code: state, subnational1Name: state, locId: `L-${speciesCode}`, locName: comName, subId: `${speciesCode}${i}`, userDisplayName: `${speciesCode}${i}`, ...over }))
  const unreviewed = { obsReviewed: false }
  const records = [
    ...bird('dowwoo', 'Downy Woodpecker', 'Dryobates pubescens', 'US-AZ', 5),
    ...bird('chbchi', 'Chestnut-backed Chickadee', 'Poecile rufescens', 'US-OR', 5),
    ...bird('brebla', "Brewer's Blackbird", 'Euphagus cyanocephalus', 'US-MN', 5),
    ...bird('yegvir', 'Yellow-green Vireo', 'Vireo flavoviridis', 'US-CA', 2, unreviewed),
    ...bird('tunbeg1', 'Tundra Bean-Goose', 'Anser serrirostris', 'US-NY', 2, unreviewed),
    // A Code 1 a whole state is chasing still leads a quiet Code 3.
    ...bird('whiibi', 'White Ibis', 'Eudocimus albus', 'US-TX', 30),
    // Code 6 is never a morning pick, whatever the chase.
    ...bird('ivbwoo', 'Ivory-billed Woodpecker', 'Campephilus principalis', 'US-AR', 9)
  ]
  const code = { 'Dryobates pubescens': 1, 'Poecile rufescens': 1, 'Euphagus cyanocephalus': 1, 'Vireo flavoviridis': 3, 'Anser serrirostris': 3, 'Eudocimus albus': 1, 'Campephilus principalis': 6 }
  const picks = pickRarities(records, { codeOf: (g) => code[g.sciName] ?? null })
  assert.deepEqual(picks.map((p) => p.comName), ['White Ibis', 'Yellow-green Vireo', 'Tundra Bean-Goose', 'Downy Woodpecker', 'Chestnut-backed Chickadee', "Brewer's Blackbird"])
  // Before the change (Code 3 +4, Code 1 +0) the three oddities scored 13.2 and the Code 3s 11.2.
  assert.deepEqual(picks.map((p) => p.score), [15.9, 15.2, 15.2, 11.2, 11.2, 11.2])
  assert.ok(!picks.some((p) => p.aba === 6))
})

test('the instant alert counts a rarity from its first report, awaiting review, but never a rejected one', () => {
  const { isRejected } = require('../lib/hqDesk')
  assert.deepEqual([isRejected({ obsValid: false, obsReviewed: true }), isRejected({ obsValid: false, obsReviewed: false }), isRejected({ obsValid: true, obsReviewed: true })], [true, false, false])
  const first = [rec({ speciesCode: 'yebwar3', comName: 'Yellow-browed Warbler', obsValid: false, obsReviewed: false })]
  assert.equal(pickRarities(first).length, 0, 'the morning desk waits for a chase or a review')
  assert.equal(pickRarities(first, { lone: true, pending: true }).length, 1)
  assert.equal(pickRarities([{ ...first[0], obsReviewed: true }], { lone: true, pending: true }).length, 0)
})

test('codes 3-5 are shown and lead, rarest first; 1-2 and 6 keep their place', () => {
  const { rarestFirst, isShown } = require('../lib/abaCodes')
  const { sightingNotification } = require('../lib/notifications')
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(isShown), [false, false, true, true, true, false])
  const items = [{ n: 'a', aba: 1 }, { n: 'b', aba: 3 }, { n: 'c', aba: null }, { n: 'd', aba: 5 }, { n: 'e', aba: 6 }, { n: 'f', aba: 3 }]
  assert.deepEqual(rarestFirst(items).map((i) => i.n), ['d', 'b', 'f', 'a', 'c', 'e'])
  const s = { speciesCode: 'roahaw', comName: 'Roadside Hawk', subId: 'S1', locName: 'Estero Llano Grande', obsDt: '2026-10-28 08:00', lat: 26.1, lng: -97.9, kind: 'notable' }
  assert.equal(sightingNotification({ ...s, aba: 4 }).title, '❗ ABA Code 4: Roadside Hawk reported nearby')
  assert.equal(sightingNotification({ ...s, aba: 1 }).title, '❗ Notable: Roadside Hawk reported nearby')
})

test('Canada and Mexico: areas stand alone in drafts, and a Mexican bird has no ABA code', () => {
  const ontario = { subnational1Code: 'CA-ON', subnational1Name: 'Ontario', subnational2Name: 'Toronto', locName: 'Tommy Thompson Park' }
  const [pick] = pickRarities(Array.from({ length: 3 }, (_, i) => rec({ ...ontario, subId: `C${i}`, userDisplayName: `C${i}` })))
  const text = draftPost(pick, 'x', '2026-10-27')
  assert.match(text, /^🚨 Anhinga in Ontario\n📍 Tommy Thompson Park, Toronto\n/)
  assert.match(text, /#Ontariobirds/)
  const jalisco = { subnational1Code: 'MX-JAL', subnational1Name: 'Jalisco', subnational2Name: 'Zapopan', locName: 'Bosque La Primavera' }
  const [mx] = pickRarities(Array.from({ length: 3 }, (_, i) => rec({ ...jalisco, subId: `M${i}`, userDisplayName: `M${i}` })))
  assert.match(draftPost(mx, 'x', '2026-10-27'), /📍 Bosque La Primavera, Zapopan\n/)
})

test('the desk reads every covered country, and one that fails is left out rather than sinking the morning', async () => {
  const { notableEverywhere } = require('../lib/hqDesk')
  const ebird = require('../lib/ebird')
  const original = ebird.countryNotable
  const asked = []
  ebird.countryNotable = async (country) => { asked.push(country); if (country === 'CA') throw new Error('eBird is busy'); return [rec({ subnational1Code: `${country}-XX` })] }
  try {
    const all = await notableEverywhere()
    assert.deepEqual(asked, ['US', 'CA', 'MX', 'ZA'])
    assert.deepEqual(all.map((r) => r.subnational1Code), ['US-XX', 'MX-XX', 'ZA-XX'])
  } finally { ebird.countryNotable = original }
})

test('a regular draft credits the finder on the place line, and drops it before shortening the place', () => {
  const { draftPost } = require('../lib/hqDesk')
  const pick = { speciesCode: 'verfly', comName: 'Vermilion Flycatcher', state: 'US-IL', stateName: 'Illinois', aba: 2, checklists: 6, confirmed: 2, latest: '2026-11-01 08:00', place: { locId: 'L5', locName: 'Kettle Grove Forest Preserve', county: 'Lake' }, credit: { name: 'Jane Finder', others: 5, observers: 6, firstDay: '2026-10-28', verified: true } }
  const text = draftPost(pick, 'https://bird-alert.vercel.app/share/s/abcdefghij', '2026-11-02')
  assert.match(text, /📍 Kettle Grove Forest Preserve, Lake Co\. · found by Jane Finder\n/)
  const long = draftPost({ ...pick, place: { ...pick.place, locName: 'A '.repeat(110) } }, 'https://bird-alert.vercel.app/share/s/abcdefghij', '2026-11-02')
  assert.ok(long.length <= 280)
  assert.doesNotMatch(long, /found by/)
})


test('a chase counts against its state: a dozen checklists in a quiet state outranks a dozen in a busy one', () => {
  const chased = (code, name, state, stateName, n) => Array.from({ length: n }, (_, i) => rec({ speciesCode: code, comName: name, subnational1Code: state, subnational1Name: stateName, subId: `${code}${i}`, userDisplayName: `${code}B${i}` }))
  const records = [...chased('tx1', 'Texas Bird', 'US-TX', 'Texas', 12), ...chased('nd1', 'Dakota Bird', 'US-ND', 'North Dakota', 12), ...chased('ia1', 'Iowa Bird', 'US-IA', 'Iowa', 12)]
  const plain = pickRarities(records)
  assert.equal(new Set(plain.map((p) => p.score)).size, 1, 'without activity the three tie')
  const levels = { 'US-TX': 1500, 'US-IA': 150, 'US-ND': 70 }
  const scaled = pickRarities(records, { activityOf: (st) => levels[st] })
  assert.deepEqual(scaled.map((p) => p.comName), ['Dakota Bird', 'Iowa Bird', 'Texas Bird'])
  assert.equal(scaled.find((p) => p.state === 'US-IA').effortScale, 1, 'the middle state is the yardstick')
  assert.equal(scaled.find((p) => p.state === 'US-TX').effortScale, 0.33, 'a busy state is scaled down, never below a third')
  assert.ok(scaled[0].score - scaled[2].score < 8, 'the swing stays modest next to an ABA code bonus')
  assert.equal(pickRarities(records, { activityOf: (st) => (st === 'US-TX' ? 1500 : null) })[0].effortScale, 1, 'one known state is its own yardstick')
})

test('states take turns: last week\'s picks and today\'s own count against a state, and a big enough bird still wins', () => {
  const p = (id, state, score) => ({ speciesCode: id, state, score, checklists: 5 })
  const picks = [p('a', 'US-FL', 20), p('b', 'US-FL', 19), p('c', 'US-TX', 18.5), p('d', 'US-OH', 17.5), p('e', 'US-FL', 30)]
  const today = spreadStates(picks)
  // Florida's 30 leads; its next bird (20, less 1.5) ties Texas's 18.5 and goes first; a third Florida bird drops behind Ohio.
  assert.deepEqual(today.map((x) => x.speciesCode), ['e', 'a', 'c', 'd', 'b'])
  assert.equal(today[1].fatigue, STATE_FATIGUE, 'a second Florida bird carries one step of fatigue')
  const lately = new Map([['US-FL', 3], ['US-TX', 1]])
  const week = spreadStates(picks, { lately })
  assert.equal(week[0].speciesCode, 'e', 'a mega still leads even from a busy week')
  assert.equal(week[1].speciesCode, 'd', 'a state with no picks this week moves up')
  assert.ok(week.every((x) => x.fatigue <= 6 + STATE_FATIGUE * 2), 'the weekly part is capped; today\'s own picks add on top')
  const capped = spreadStates([p('t1', 'US-TX', 27), p('t2', 'US-TX', 26), p('n1', 'CA-NL', 19)], { lately: new Map([['US-TX', 18]]) })
  assert.deepEqual(capped.map((x) => x.speciesCode), ['t1', 'n1', 't2'], 'a second bird from a capped state still pays for the first')
})
