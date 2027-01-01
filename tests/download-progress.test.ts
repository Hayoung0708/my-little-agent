import { afterEach, expect, it, vi } from 'vitest'
import { createSession, proofreader, summarizer, translator } from '../src/index'
import type { CreateOptions } from '../src/types'

afterEach(() => vi.unstubAllGlobals())

// 캐시된 모델도 monitor가 있으면 0과 1을 보낸다.
function emitProgress({ monitor }: CreateOptions) {
  monitor?.({
    addEventListener: (_, listener) => {
      listener({ loaded: 0 })
      listener({ loaded: 1 })
    },
  })
}

it.each(['available', 'downloadable', 'downloading', 'unavailable'])(
  'Prompt API 상태가 %s일 때 진행률을 구분한다',
  async (state) => {
    const availability = vi.fn().mockResolvedValue(state)
    const create = vi.fn(emitProgress)
    vi.stubGlobal('LanguageModel', { availability, create })
    const expectedOutputs = [{ type: 'text' as const, languages: ['ko'] }]
    const onDownloadProgress = vi.fn()
    await createSession({ expectedOutputs, onDownloadProgress })
    expect(availability).toHaveBeenCalledExactlyOnceWith({ expectedOutputs })
    expect(create).toHaveBeenCalledOnce()
    expect(onDownloadProgress.mock.calls).toEqual(
      state === 'downloadable' || state === 'downloading' ? [[0], [1]] : [],
    )
  },
)

it('진행률을 요청하지 않으면 조회하지 않고, 조회 실패도 세션 생성을 막지 않는다', async () => {
  const availability = vi.fn().mockRejectedValue(new Error('조회 실패'))
  const create = vi.fn(emitProgress)
  vi.stubGlobal('LanguageModel', { availability, create })
  await createSession()
  expect(availability).not.toHaveBeenCalled()
  const onDownloadProgress = vi.fn()
  await createSession({ onDownloadProgress })
  expect(create).toHaveBeenCalledTimes(2)
  expect(onDownloadProgress).not.toHaveBeenCalled()
})

it('언어 감지와 번역은 각자 확인한 상태를 한 번씩만 사용한다', async () => {
  const detect = vi.fn().mockResolvedValue('available')
  const translate = vi.fn().mockResolvedValue('downloading')
  vi.stubGlobal('LanguageDetector', {
    availability: detect,
    create: (options: CreateOptions) => {
      emitProgress(options)
      return { detect: () => [{ detectedLanguage: 'en', confidence: 1 }], destroy() {} }
    },
  })
  vi.stubGlobal('Translator', {
    availability: translate,
    create: (options: CreateOptions) => {
      emitProgress(options)
      return { translate: () => '안녕' }
    },
  })
  const onDownloadProgress = vi.fn()
  expect(await translator({ to: 'ko', onDownloadProgress }).run('Hi')).toBe('안녕')
  expect(detect).toHaveBeenCalledOnce()
  expect(translate).toHaveBeenCalledExactlyOnceWith({
    sourceLanguage: 'en',
    targetLanguage: 'ko',
  })
  expect(onDownloadProgress.mock.calls).toEqual([[0], [1]])
})

it('캐시된 Task 모델은 run과 직접 호출 모두 진행률을 보내지 않는다', async () => {
  const availability = vi.fn().mockResolvedValue('available')
  const create = (options: CreateOptions) => {
    emitProgress(options)
    return { summarize: () => '요약', proofread: () => ({ correctedInput: '교정' }) }
  }
  vi.stubGlobal('Summarizer', { availability, create })
  vi.stubGlobal('Proofreader', { availability, create })
  const onDownloadProgress = vi.fn()
  expect(await summarizer({ onDownloadProgress }).run('글')).toBe('요약')
  expect((await proofreader({ onDownloadProgress }).proofread('글')).correctedInput).toBe(
    '교정',
  )
  expect(availability).toHaveBeenCalledTimes(2)
  expect(onDownloadProgress).not.toHaveBeenCalled()
})
