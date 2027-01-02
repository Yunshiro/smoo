import { describe, expect, it } from 'vitest'
import { parseRecordJson, splitArgs } from './helpers'

describe('splitArgs', () => {
  it('returns an empty list for blank input', () => {
    expect(splitArgs('')).toEqual([])
    expect(splitArgs('   ')).toEqual([])
  })

  it('parses a JSON array and stringifies its items', () => {
    expect(splitArgs('["-y", "pkg", 1]')).toEqual(['-y', 'pkg', '1'])
  })

  it('falls back to shell-like splitting when JSON is invalid or not an array', () => {
    expect(splitArgs('["unterminated"')).toEqual(['["unterminated"'])
    expect(splitArgs('{"a": 1}')).toEqual(['{"a":', '1}'])
  })

  it('splits whitespace-delimited arguments and keeps quoted groups intact', () => {
    expect(splitArgs('  -y  @modelcontextprotocol/server-filesystem "C:\\My Notes"  ')).toEqual([
      '-y',
      '@modelcontextprotocol/server-filesystem',
      'C:\\My Notes',
    ])
    expect(splitArgs("-a 'hello world'")).toEqual(['-a', 'hello world'])
    expect(splitArgs('""')).toEqual([''])
  })
})

describe('parseRecordJson', () => {
  it('returns undefined for blank input', () => {
    expect(parseRecordJson('', '环境变量')).toBeUndefined()
    expect(parseRecordJson('   ', '环境变量')).toBeUndefined()
  })

  it('returns a string record for an object with string values', () => {
    expect(parseRecordJson('{"API_KEY":"abc","X-Test":"1"}', '环境变量')).toEqual({
      API_KEY: 'abc',
      'X-Test': '1',
    })
  })

  it('returns undefined for an empty object', () => {
    expect(parseRecordJson('{}', '请求头')).toBeUndefined()
  })

  it('throws a label-prefixed error for invalid JSON', () => {
    expect(() => parseRecordJson('{oops', '环境变量')).toThrow('环境变量需要填写合法 JSON 对象')
  })

  it('throws when the parsed JSON is not a plain object', () => {
    expect(() => parseRecordJson('[]', '请求头')).toThrow('请求头需要填写 JSON 对象')
    expect(() => parseRecordJson('null', '请求头')).toThrow('请求头需要填写 JSON 对象')
    expect(() => parseRecordJson('"text"', '请求头')).toThrow('请求头需要填写 JSON 对象')
  })

  it('throws when any value is not a string', () => {
    expect(() => parseRecordJson('{"A": 1}', '环境变量')).toThrow('环境变量中 A 的值必须是字符串')
    expect(() => parseRecordJson('{"A": {"nested": "x"}}', '请求头')).toThrow(
      '请求头中 A 的值必须是字符串',
    )
  })
})
