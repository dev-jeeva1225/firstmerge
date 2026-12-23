import type { Tier } from '@/lib/health'

export const TIER_COLOR: Record<Tier, string> = {
  welcoming: '#3ddc97',
  mixed: '#f5b445',
  cold: '#ff6b81',
  unscored: '#6cb6ff',
  closed: '#56628f',
}
