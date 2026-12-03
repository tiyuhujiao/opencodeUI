type UsageNumberFormatOptions = Intl.NumberFormatOptions & {
  roundingMode: 'floor' | 'halfExpand'
}

export function formatUsageTokens(value: number, language: string, partial = false): string {
  const options: UsageNumberFormatOptions = {
    maximumFractionDigits: 0,
    roundingMode: partial ? 'floor' : 'halfExpand'
  }
  return new Intl.NumberFormat(language, options).format(value)
}

export function formatUsageCost(value: number, partial = false): string {
  const options: UsageNumberFormatOptions = {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: value > 0 && value < 0.000001 ? 2 : 6,
    notation: value > 0 && value < 0.000001 ? 'scientific' : 'standard',
    // A partial total is a lower bound, so its displayed value must not round up.
    roundingMode: partial ? 'floor' : 'halfExpand'
  }
  return new Intl.NumberFormat('en-US', options).format(value)
}
