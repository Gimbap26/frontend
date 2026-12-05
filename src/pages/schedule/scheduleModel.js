/*
 * 일정 화면의 계산/판정 로직 모음 (화면 렌더와 분리된 순수 함수들).
 *
 * 하는 일
 *  - 날짜 문자열 유틸 (ISO <-> 연·월·일)
 *  - 자금 날씨 등급 정의와 판정 (잔액 + 그날의 금융 이벤트 기준)
 *  - 달력 그리드용 날짜 셀 목록 생성
 *  - 이번 달 주요 지점(큰 지출일 / 최저 잔액일 / 급여일) 추출
 *
 * 금액 포맷은 여기서 하지 않는다. 화면이 utils/format.js 로 처리한다.
 */

/*
 * 자금 날씨 등급.
 *
 * 날씨 탭(4단계)과 일치하도록 맞췄다: 맑음 / 흐림 / 비 / 폭풍
 *  - SUNNY(맑음): 잔액 여유가 충분한 구간
 *  - CLOUDY(흐림): 잔액이 기준치에 근접한 주의 구간
 *  - RAINY(비): 당일 지출이 집중돼 여유 자금이 부족할 수 있는 날
 *  - STORM(폭풍): 잔액이 가장 낮아지는 최저점 구간
 *
 * FAIR 는 제거했다. 날씨 탭에 없는 단계라 두 화면이 달랐기 때문이다.
 * 기존에 FAIR 를 표시하던 구간(중간 잔액)은 CLOUDY 로 흡수된다.
 *
 * PAYDAY 는 등급이 아니라 "급여 입금일" 전용 표시이므로 사다리에서 제외한다.
 */
export const WEATHER = {
  SUNNY: { emoji: '☀️', label: '맑음' },
  CLOUDY: { emoji: '☁️', label: '흐림' },
  RAINY: { emoji: '🌧️', label: '비' },
  STORM: { emoji: '⛈️', label: '폭풍' },
  PAYDAY: { emoji: '🌟', label: '입금' },
}

// 나쁨 -> 좋음 순서. 시뮬레이터가 몇 단계 좋아졌는지 셀 때 쓴다.
const WEATHER_LADDER = ['STORM', 'RAINY', 'CLOUDY', 'SUNNY']

/*
 * 가용자금 기준 날씨 판정표. (백엔드 판정 기준과 동일)
 *  - 폭풍: 10만 원 미만
 *  - 비:   10만 ~ 30만 원 미만
 *  - 흐림: 30만 ~ 70만 원 미만
 *  - 맑음: 70만 원 이상
 */
const AVAILABLE_FUNDS_THRESHOLDS = [
  { min: 700_000, weather: 'SUNNY' },
  { min: 300_000, weather: 'CLOUDY' },
  { min: 100_000, weather: 'RAINY' },
]

/*
 * 달력 아래 범례. 날씨 탭의 4단계와 동일하게 맞췄다.
 * 지출 집중(비)과 폭풍은 아래 주요 지점 카드가 설명하지만,
 * 달력에 이모지로 표시되므로 범례에도 함께 두어 의미를 바로 알 수 있게 한다.
 * 입금(🌟)은 날씨 등급이 아니라 별도 표시라 범례에서 제외한다.
 */
export const WEATHER_LEGEND = ['SUNNY', 'CLOUDY', 'RAINY', 'STORM']

// 종합 판정 문구. 시뮬레이터 결과 박스와 카드 부제에서 쓴다.
// 날씨 탭 라벨을 그대로 쓴다.
export const WEATHER_SUMMARY = {
  SUNNY: '맑음',
  CLOUDY: '흐림',
  RAINY: '비',
  STORM: '폭풍',
}

// 하루 지출 합계가 이 금액을 넘으면 "지출 집중일(RAINY)"로 본다.
const HEAVY_SPENDING = 200_000

/*
 * 잔액 여유도 임계값.
 * 백엔드가 날짜별 weather 를 주면 이 상수를 제거하고 그 값으로 대체한다.
 */
const BALANCE_SUNNY = 2_300_000

// 일요일 시작 요일 라벨 (참고 시안 기준)
export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']

// "2026-09-01" -> { year, month(0기준) }
export function parseMonth(iso) {
  const [year, month] = iso.split('-').map(Number)
  return { year, month: month - 1 }
}

// year, month(0기준), day -> "2026-09-25"
export function toIso(year, month, day) {
  const mm = String(month + 1).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  return `${year}-${mm}-${dd}`
}

// 두 ISO 날짜 사이의 일수. (to - from, 음수면 이미 지난 날짜)
export function daysBetween(fromIso, toIsoDate) {
  const from = new Date(`${fromIso}T00:00:00`)
  const to = new Date(`${toIsoDate}T00:00:00`)
  return Math.round((to - from) / 86_400_000)
}

// 금융 이벤트를 날짜별로 묶는다. (달력 셀에서 바로 꺼내 쓰기 위한 Map)
export function groupEventsByDate(items) {
  const map = new Map()
  for (const item of items) {
    if (!map.has(item.date)) map.set(item.date, [])
    map.get(item.date).push(item)
  }
  return map
}

/*
 * 하루의 자금 날씨 판정. 날씨 탭의 4단계(맑음/흐림/비/폭풍)와 일치한다.
 * 우선순위: 급여 입금 > 최저 잔액일 > 지출 집중일 > 잔액 여유도
 * 잔액 정보가 없는 날(이전/다음 달 칸 등)은 null 을 돌려준다.
 */
export function weatherForDay({ items = [], balance, isMinimumDate = false }) {
  const hasIncome = items.some((item) => item.type === 'income')
  if (hasIncome) return 'PAYDAY'
  if (isMinimumDate) return 'STORM'

  const expenseTotal = items
    .filter((item) => item.type === 'expense')
    .reduce((sum, item) => sum + item.amount, 0)
  if (expenseTotal >= HEAVY_SPENDING) return 'RAINY'

  if (balance == null) return null
  // FAIR 를 제거하고 SUNNY / CLOUDY 두 단계로 단순화했다. (날씨 탭과 동일)
  if (balance >= BALANCE_SUNNY) return 'SUNNY'
  return 'CLOUDY'
}

// 가용자금으로 날씨를 판정한다. (시뮬레이터용, 기준표는 위 AVAILABLE_FUNDS_THRESHOLDS)
export function weatherForAvailableFunds(amount) {
  return AVAILABLE_FUNDS_THRESHOLDS.find(({ min }) => amount >= min)?.weather ?? 'STORM'
}

// from 에서 to 로 몇 단계 바뀌었는지. 좋아지면 양수, 나빠지면 음수. (사다리에 없는 값이면 0)
export function weatherStepDiff(from, to) {
  const start = WEATHER_LADDER.indexOf(from)
  const end = WEATHER_LADDER.indexOf(to)
  if (start === -1 || end === -1) return 0
  return end - start
}

// 두 날씨 중 더 좋은 쪽. (사다리에 없는 값은 무시한다)
export function betterWeather(a, b) {
  return WEATHER_LADDER.indexOf(b) > WEATHER_LADDER.indexOf(a) ? b : a
}

// 두 날씨 중 더 나쁜 쪽. (사다리에 없는 값은 무시한다)
export function worseWeather(a, b) {
  const ib = WEATHER_LADDER.indexOf(b)
  return ib !== -1 && ib < WEATHER_LADDER.indexOf(a) ? b : a
}

/*
 * 달력 그리드용 날짜 셀 목록.
 * 일요일 시작이고, 앞뒤 빈칸은 이전/다음 달 날짜로 채워 6주 격자가 끊기지 않게 한다.
 *
 * 각 셀: { iso, day, inMonth, weekday, weather, hasIncome, hasExpense }
 */
export function buildCalendarDays({ year, month, eventsByDate, balanceByDate, minimumBalanceDate }) {
  const firstWeekday = new Date(year, month, 1).getDay() // 0 = 일요일
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const prevMonthDays = new Date(year, month, 0).getDate()

  const cells = []

  // 앞쪽: 이전 달 마지막 날짜들
  for (let i = firstWeekday - 1; i >= 0; i -= 1) {
    cells.push({ year, month: month - 1, day: prevMonthDays - i, inMonth: false })
  }
  // 이번 달
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({ year, month, day, inMonth: true })
  }
  // 뒤쪽: 다음 달 시작 날짜들 (마지막 주를 7칸으로 맞춘다)
  const trailing = (7 - (cells.length % 7)) % 7
  for (let day = 1; day <= trailing; day += 1) {
    cells.push({ year, month: month + 1, day, inMonth: false })
  }

  return cells.map((cell) => {
    // month 가 -1 이나 12 여도 Date 가 연도를 알아서 넘겨준다.
    const date = new Date(cell.year, cell.month, cell.day)
    const iso = toIso(date.getFullYear(), date.getMonth(), date.getDate())
    const items = eventsByDate.get(iso) ?? []

    return {
      iso,
      day: cell.day,
      inMonth: cell.inMonth,
      weekday: date.getDay(),
      weather: cell.inMonth
        ? weatherForDay({
            items,
            balance: balanceByDate.get(iso),
            isMinimumDate: iso === minimumBalanceDate,
          })
        : null,
      hasIncome: items.some((item) => item.type === 'income'),
      hasExpense: items.some((item) => item.type === 'expense'),
    }
  })
}

/*
 * 이번 달 주요 지점 3개.
 *  - expense: 달력의 🌧️ 기준과 같은 날 — 하루 지출 합계가 가장 큰 날
 *  - minimum: 예상 잔액이 가장 낮은 날 (forecasts.minimumBalanceDate)
 *  - income: 급여 등 가장 큰 예정 입금일
 * 해당 데이터가 없으면 그 항목은 빠진다. (카드 개수는 1~3개)
 */
export function buildMilestones({ events, forecast }) {
  const milestones = []

  // 날짜별 지출 합계를 구해 가장 많은 날을 고른다.
  // → 달력의 🌧️(RAINY: 하루 합계 ≥ HEAVY_SPENDING) 기준과 일치한다.
  const expenseByDate = new Map()
  for (const item of events) {
    if (item.type !== 'expense') continue
    expenseByDate.set(item.date, (expenseByDate.get(item.date) ?? 0) + item.amount)
  }
  if (expenseByDate.size > 0) {
    const [topDate, topAmount] = [...expenseByDate.entries()].sort((a, b) => b[1] - a[1])[0]
    milestones.push({
      key: 'expense',
      tone: 'expense',
      date: topDate,
      title: '지출 집중',
      amount: topAmount,
      kind: 'expense',
    })
  }

  if (forecast.minimumBalanceDate) {
    milestones.push({
      key: 'minimum',
      tone: 'warning',
      date: forecast.minimumBalanceDate,
      title: '최저점 구간',
      amount: forecast.minimumBalance,
      kind: 'balance',
    })
  }

  const biggestIncome = events
    .filter((item) => item.type === 'income')
    .sort((a, b) => b.amount - a.amount)[0]
  if (biggestIncome) {
    milestones.push({
      key: 'income',
      tone: 'income',
      date: biggestIncome.date,
      title: `${biggestIncome.title} 입금일`,
      amount: biggestIncome.amount,
      kind: 'income',
    })
  }

  return milestones
}

/*
 * 다음 급여일. (오늘 포함 이후의 가장 이른 입금 이벤트)
 * 주어진 이벤트 중에 없으면 null 을 돌려준다. (다음 달 조회는 useNextPayday 가 맡는다)
 */
export function findNextPayday(events, todayIso) {
  return (
    events
      .filter((item) => item.type === 'income' && item.date >= todayIso)
      .map((item) => item.date)
      .sort()[0] ?? null
  )
}

// "2026-12" -> "2027-01"
export function nextMonthKey(monthKey) {
  const [year, month] = monthKey.split('-').map(Number)
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
}
