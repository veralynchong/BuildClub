import { test } from 'node:test'
import assert from 'node:assert/strict'
import { videoTitle, videoDisplayTitle } from '../src/lib/videoTitle.ts'
import { videoFromLink, withTypedTitle } from '../src/lib/research.ts'
import { subjectOf } from '../src/lib/hooks.ts'

test('hashtags, mentions and "ib:" credits are dropped from a title', () => {
  assert.equal(videoTitle('Crispy tofu in 10 min #tofu #vegan '), 'Crispy tofu in 10 min')
  assert.equal(videoTitle('Tofu shawarma ib: @alexkhosieyo'), 'Tofu shawarma')
  assert.equal(videoTitle('Best dumplings with @chef | #food'), 'Best dumplings with')
})

test('a line of only tags keeps its text rather than going blank', () => {
  assert.equal(videoTitle('#tofu #vegan'), '#tofu #vegan')
})

const at = Date.UTC(2026, 10, 30, 12)
test('a URL-only hook becomes "@author · date", never the URL', () => {
  const tt = 'https://www.tiktok.com/@chefmia/video/7301234567890'
  assert.equal(videoDisplayTitle({ hook: tt, handle: 'tiktok.com', platform: 'tiktok', url: tt, fetchedAt: at }), '@chefmia · 30 Nov')
  const ig = 'https://www.instagram.com/reel/Cx12AbC/'
  assert.equal(videoDisplayTitle({ hook: ig, handle: 'instagram.com', platform: 'instagram', url: ig, fetchedAt: at }), 'Instagram video · 30 Nov')
  assert.equal(videoDisplayTitle({ hook: ig, handle: 'lena', platform: 'instagram', url: ig, fetchedAt: at }), '@lena · 30 Nov')
  assert.equal(videoDisplayTitle({ hook: ig, handle: 'instagram.com', platform: 'instagram' }), 'Instagram video')
})

test('a caption wins once the breakdown has one; a typed hook is kept', () => {
  const ig = 'https://www.instagram.com/reel/Cx12AbC/'
  assert.equal(videoDisplayTitle({ hook: ig, handle: 'x', caption: 'Crispy tofu in 10 min #tofu\nmore', fetchedAt: at }), 'Crispy tofu in 10 min')
  assert.equal(videoDisplayTitle({ hook: 'Tofu #vegan', handle: 'x', fetchedAt: at }), 'Tofu')
})

// The 30 Nov repro: a typed title plus a TikTok link, then "Pick this".
const link = {
  url: 'https://www.tiktok.com/@ifoodwithu/video/7698178582895529236',
  platform: 'tiktok',
  account: 'ifoodwithu',
  followers: 0,
  views: 0,
  hook: '',
  keywords: [],
  notes: '',
}

test('a typed title replaces the URL on the video and its format', () => {
  const { video, format } = videoFromLink(link, at)
  assert.equal(video.hook, link.url)
  const typed = withTypedTitle(video, format, '  Honey garlic chicken ')
  assert.equal(typed.video.hook, 'Honey garlic chicken')
  assert.equal(typed.format.name, 'Honey garlic chicken')
  assert.equal(videoDisplayTitle(typed.video), 'Honey garlic chicken')
  assert.equal(subjectOf(typed.format, typed.video), 'honey garlic chicken')
})

test('no typed title, or a URL as the title, leaves the video alone', () => {
  const { video, format } = videoFromLink(link, at)
  assert.equal(withTypedTitle(video, format, '').video, video)
  assert.equal(withTypedTitle(video, format, link.url).video, video)
  const real = withTypedTitle({ ...video, hook: 'Already named' }, format, 'Other')
  assert.equal(real.video.hook, 'Already named')
})

test('a URL name never becomes the subject of the openings', () => {
  const { video, format } = videoFromLink(link, at)
  assert.notEqual(subjectOf(format, video), 'https')
  assert.equal(subjectOf(format, video), 'this')
})
