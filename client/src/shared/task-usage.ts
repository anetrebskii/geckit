/** Unix milliseconds. The range includes from and excludes to. */
export interface TaskUsageQuery {
  readonly from: number
  readonly to: number
  readonly take: number
  readonly skip: number
}

export interface TaskUsageTokens {
  /** All input tokens, including cached input and cache writes. */
  readonly inputTokens: number
  readonly cachedInputTokens: number
  readonly cacheWriteInputTokens: number
  /** All output tokens, including reasoning where the provider counts it as output. */
  readonly outputTokens: number
  readonly totalTokens: number
}

export interface TaskUsageItem extends TaskUsageTokens {
  readonly id: string
  readonly root: string
}

export interface TaskUsagePage {
  readonly items: readonly TaskUsageItem[]
  readonly hasMore: boolean
}

export function validateTaskUsage(query: TaskUsageQuery): void {
  if (!Number.isSafeInteger(query.from) || !Number.isSafeInteger(query.to) || query.from < 0 || query.to <= query.from ||
    !Number.isSafeInteger(query.take) || query.take < 1 || query.take > 100 ||
    !Number.isSafeInteger(query.skip) || query.skip < 0) {
    throw new Error('Task usage requires a date range, take between 1 and 100, and a nonnegative skip.')
  }
}
