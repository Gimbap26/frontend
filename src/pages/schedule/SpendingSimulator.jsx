import { DiningIcon, SlidersIcon, SubscriptionIcon } from './icons.jsx'
import { WalletIcon } from '../accounts/icons.jsx'
import { WEATHER, WEATHER_SUMMARY, weatherStepDiff } from './scheduleModel.js'
import { formatWon } from '../../utils/format.js'

/*
 * 스마트 지출 최적화 시뮬레이터.
 * 절감 옵션을 켜거나 추가 지출 금액을 넣으면 하루 권장 지출과 자금 날씨가 어떻게 바뀌는지 보여준다.
 *
 * 켠 옵션·입력 금액 상태와 금액 계산은 Schedule 이 갖고 있다.
 * 같은 값을 위쪽 AI 리포트도 쓰기 때문에, 시뮬레이터를 조작하면 리포트 금액도 함께 바뀐다.
 * 날씨는 (가용자금 + 절감액 - 추가 지출)을 백엔드 기준표로 판정한다. 판정은 Schedule 에서 하고
 * 이 컴포넌트는 현재/예상 날씨를 받아 몇 단계 바뀌었는지만 표시한다.
 *
 * 백엔드 연결 시 POST /available-funds/simulations 결과로 대체할 수 있다.
 */

// 옵션 아이콘 (mockData 의 icon 값과 연결)
const OPTION_ICON = {
  subscription: SubscriptionIcon,
  dining: DiningIcon,
}

// 입력 가능한 최대 자릿수 (999,999,999원)
const MAX_DIGITS = 9

// 결과 박스 색: 좋아질수록 파랑이 진해지고, 나빠질수록 주황 → 빨강으로 바뀐다.
const UP_TONE = [
  { box: 'border-[#E2E8F0] bg-[#F8FAFC]', badge: 'border-[0.791px] border-[#E2E8F0] bg-surface text-[#62748E]' },
  { box: 'border-[#DBEAFE] bg-[#EFF6FF]', badge: 'bg-[#155DFC] text-white' },
  { box: 'border-[#BAE6FD] bg-[#E0F2FE]', badge: 'bg-[#1447E6] text-white' },
]
const DOWN_TONE = [
  { box: 'border-[#FDE68A] bg-[#FFFBEB]', badge: 'bg-[#F59E0B] text-white' },
  { box: 'border-[#FECACA] bg-[#FEF2F2]', badge: 'bg-[#E7000B] text-white' },
]

function resultTone(steps) {
  if (steps < 0) return DOWN_TONE[Math.min(-steps, DOWN_TONE.length) - 1]
  return UP_TONE[Math.min(steps, UP_TONE.length - 1)]
}

function resultBadge(hasChanges, steps) {
  if (!hasChanges) return '기본 상태'
  if (steps > 0) return `${steps}단계 상향`
  if (steps < 0) return `${-steps}단계 하향`
  return '날씨 유지'
}

function Toggle({ on, label, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className={`relative h-[24px] w-[44px] shrink-0 cursor-pointer rounded-full transition-colors ${on ? 'bg-[#155DFC]' : 'bg-[#CAD5E2]'}`}
    >
      <span
        className={`absolute top-[2px] left-0 h-[20px] w-[20px] rounded-full bg-white shadow-[0_1px_3px_rgba(29,43,68,0.2)] transition-transform ${
          on ? 'translate-x-[22px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  )
}

// 추가 지출 금액 입력. 숫자만 받고 천 단위 쉼표를 붙여 보여준다.
function AmountInput({ value, onChange }) {
  function handleChange(event) {
    const digits = event.target.value.replace(/\D/g, '').slice(0, MAX_DIGITS)
    onChange(digits ? Number(digits) : 0)
  }

  return (
    <div className="flex items-center justify-between gap-[10px] rounded-[14px] border-[0.791px] border-hairline bg-[#F8FAFC] px-[14px] py-[12px]">
      <div className="flex min-w-0 items-center gap-[10px]">
        <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] bg-surface text-[#155DFC] shadow-[0_1px_4px_rgba(29,43,68,0.06)]">
          <WalletIcon size={18} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[14px] font-bold leading-[20px] text-[#1D293D]">추가 지출 가정</p>
          <p className="mt-[2px] truncate text-[13px] font-semibold leading-[18px] text-[#90A1B9]">쓸 금액을 넣어보세요</p>
        </div>
      </div>
      <label className="flex shrink-0 items-center gap-[4px] rounded-[10px] border-[0.791px] border-[#E2E8F0] bg-surface px-[10px] py-[6px] transition-colors focus-within:border-[#155DFC]">
        <input
          type="text"
          inputMode="numeric"
          aria-label="추가 지출 금액"
          placeholder="0"
          value={value > 0 ? value.toLocaleString('ko-KR') : ''}
          onChange={handleChange}
          className="w-[92px] bg-transparent text-right text-[14px] font-bold leading-[20px] text-[#1D293D] outline-none select-text placeholder:text-[#CAD5E2]"
        />
        <span className="text-[14px] font-medium leading-[20px] text-[#62748E]">원</span>
      </label>
    </div>
  )
}

function SpendingSimulator({
  options,
  picked,
  onToggle,
  extraSpending,
  onExtraSpendingChange,
  dailyBudget,
  baseDailyBudget,
  baseWeather,
  weather,
}) {
  const gain = dailyBudget - baseDailyBudget
  const hasChanges = picked.length > 0 || extraSpending > 0
  const steps = weatherStepDiff(baseWeather, weather)
  const tone = resultTone(steps)

  return (
    <section className="rounded-[18px] bg-surface px-[16px] py-[18px] shadow-[0_2px_12px_rgba(29,43,68,0.05)]">
      {/* 헤더 */}
      <div className="flex items-center gap-[8px]">
        <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[8px] bg-[#EFF6FF] text-[#155DFC]">
          <SlidersIcon size={15} />
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-bold leading-[21px] text-[#0F172B]">스마트 지출 최적화 시뮬레이터</h2>
          <p className="truncate text-[13px] font-medium leading-[18px] text-[#90A1B9]">
            소비를 조율하면 금융 날씨가 어떻게 바뀌는지 볼 수 있어요
          </p>
        </div>
      </div>

      {/* 절감 옵션 토글 + 추가 지출 입력 */}
      <div className="mt-[12px] flex flex-col gap-[8px]">
        {options.map((option) => {
          const Icon = OPTION_ICON[option.icon] ?? SubscriptionIcon
          const on = picked.includes(option.id)
          return (
            <div
              key={option.id}
              className="flex items-center justify-between gap-[10px] rounded-[14px] border-[0.791px] border-hairline bg-[#F8FAFC] px-[14px] py-[12px]"
            >
              <div className="flex min-w-0 items-center gap-[10px]">
                <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] bg-surface text-[#155DFC] shadow-[0_1px_4px_rgba(29,43,68,0.06)]">
                  <Icon size={18} />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-bold leading-[20px] text-[#1D293D]">{option.title}</p>
                  <p className="mt-[2px] text-[13px] font-semibold leading-[18px] text-[#155DFC]">
                    +{option.saving.toLocaleString('ko-KR')}원 {option.effect}
                  </p>
                </div>
              </div>
              <Toggle on={on} label={option.title} onChange={() => onToggle(option.id)} />
            </div>
          )
        })}

        <AmountInput value={extraSpending} onChange={onExtraSpendingChange} />
      </div>

      {/* 결과 */}
      <div
        className={`mt-[10px] flex items-center justify-between gap-[10px] rounded-[14px] border-[0.791px] px-[14px] py-[11px] transition-colors ${tone.box}`}
      >
        <div className="flex min-w-0 items-center gap-[10px]">
          <span className="text-[20px] leading-none">{WEATHER[weather]?.emoji ?? '☁️'}</span>
          <div className="min-w-0">
            <p className="truncate text-[14px] font-bold leading-[20px] text-[#1D293D]">
              {hasChanges ? '예상 날씨' : '현재'}: {WEATHER_SUMMARY[weather] ?? '흐림'}
            </p>
            <p className="truncate text-[13px] font-medium leading-[18px] text-[#62748E]">
              {!hasChanges
                ? '옵션을 켜거나 지출 금액을 넣어보세요'
                : `하루 자유 지출 ${formatWon(dailyBudget)} (${gain >= 0 ? '+' : '-'}${Math.abs(gain).toLocaleString('ko-KR')}원)`}
            </p>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full px-[10px] py-[4px] text-[13px] font-semibold leading-[18px] whitespace-nowrap transition-colors ${tone.badge}`}
        >
          {resultBadge(hasChanges, steps)}
        </span>
      </div>
    </section>
  )
}

export default SpendingSimulator
