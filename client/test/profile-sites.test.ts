import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { signedInSites, siteOf } from '../src/cli/profile-sites'

describe('profile sites', () => {
  it('reduces hosts to sites', () => {
    expect(siteOf('.dashboard.stripe.com')).toBe('stripe.com')
    expect(siteOf('www.google.com.tr')).toBe('google.com.tr')
    expect(siteOf('localhost')).toBeUndefined()
    expect(siteOf('127.0.0.1')).toBeUndefined()
  })

  it('lists sites with an unexpired sign-in cookie only', () => {
    const profile = mkdtempSync(join(tmpdir(), 'sites-'))
    try {
      const db = new DatabaseSync(join(profile, 'cookies.sqlite'))
      db.exec('create table moz_cookies (host text, name text, value text, expiry integer)')
      const later = Math.floor(Date.now() / 1000) + 3600
      const add = db.prepare('insert into moz_cookies values (?, ?, ?, ?)')
      add.run('.github.com', 'user_session', 'x', later)
      add.run('api.github.com', '_gh_sess', 'x', later)
      add.run('.instagram.com', 'ds_user_id', '1', later)
      add.run('.example.com', 'theme', 'dark', later)
      add.run('.old.com', 'sessionid', 'x', 1)
      db.close()
      expect(signedInSites(profile)).toEqual(['github.com', 'instagram.com'])
    } finally {
      rmSync(profile, { recursive: true })
    }
  })

  it('says nothing for a profile with no cookies', () => {
    expect(signedInSites(join(tmpdir(), 'no-such-profile'))).toEqual([])
  })
})
