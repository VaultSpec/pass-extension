import { describe, expect, it } from 'vitest'
import { matching, matchUrl, sameSite, siteOf } from '../src/shared/domain'

describe('URL matching', () => {
  it('groups by registrable domain', () => {
    expect(matchUrl('https://example.com', 'https://accounts.example.com/login')).toBe('site')
    expect(matchUrl('https://www.example.com', 'https://example.com/')).toBe('exact')
    expect(matchUrl('example.com', 'https://example.com/a')).toBe('exact')
    expect(matchUrl('https://example.co.uk', 'https://login.example.co.uk')).toBe('site')
  })

  it('never matches lookalikes or other sites', () => {
    expect(matchUrl('https://example.com', 'https://example.com.evil.net')).toBeNull()
    expect(matchUrl('https://example.com', 'https://notexample.com')).toBeNull()
    expect(matchUrl('https://bank.co.uk', 'https://other.co.uk')).toBeNull()
  })

  it('treats private suffixes as separate sites', () => {
    expect(matchUrl('https://alice.github.io', 'https://bob.github.io')).toBeNull()
    expect(matchUrl('https://alice.github.io', 'https://alice.github.io/x')).toBe('exact')
    expect(sameSite('https://a.herokuapp.com', 'https://b.herokuapp.com')).toBe(false)
  })

  it('does not offer https logins on http pages', () => {
    expect(matchUrl('https://example.com', 'http://example.com')).toBeNull()
    expect(matchUrl('http://example.com', 'https://example.com')).toBe('exact')
  })

  it('matches IPs, localhost and intranet hosts exactly, port included', () => {
    expect(matchUrl('http://192.168.1.1', 'http://192.168.1.1/admin')).toBe('exact')
    expect(matchUrl('http://192.168.1.1', 'http://192.168.1.2')).toBeNull()
    expect(matchUrl('http://localhost:3000', 'http://localhost:3000/login')).toBe('exact')
    expect(matchUrl('http://localhost:3000', 'http://localhost:4000/login')).toBeNull()
    expect(matchUrl('https://localhost:3000', 'http://localhost:3000')).toBe('exact')
    expect(matchUrl('http://nas', 'http://nas/')).toBe('exact')
    expect(matchUrl('http://a.nas', 'http://b.nas/')).toBeNull()
  })

  it('ignores other schemes and junk', () => {
    expect(siteOf('ftp://example.com')).toBeNull()
    expect(siteOf('javascript:alert(1)')).toBeNull()
    expect(siteOf('')).toBeNull()
    expect(matchUrl('not a url', 'https://example.com')).toBeNull()
  })

  it('sorts exact hosts first', () => {
    const items = [
      { id: 1, payload: { title: 'B', urls: ['https://example.com'] } },
      { id: 2, payload: { title: 'A', urls: ['https://other.com'] } },
      { id: 3, payload: { title: 'C', urls: ['https://login.example.com'] } },
    ]
    expect(matching(items, 'https://login.example.com/').map((i) => i.id)).toEqual([3, 1])
  })
})
