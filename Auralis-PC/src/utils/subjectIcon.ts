import type { Component } from 'vue'
import {
  IconMathFunction,
  IconTerminal2,
  IconAtom,
  IconFlask,
  IconDna,
  IconCpu,
  IconChartDots,
  IconLanguage,
  IconBook2,
  IconTrendingUp,
  IconBriefcase,
  IconScale,
  IconStethoscope,
  IconBuilding,
  IconPalette,
  IconSchool
} from '@tabler/icons-vue'

export const subjectIconOptions = [
  { key: 'math', component: IconMathFunction },
  { key: 'code', component: IconTerminal2 },
  { key: 'physics', component: IconAtom },
  { key: 'chemistry', component: IconFlask },
  { key: 'biology', component: IconDna },
  { key: 'computer', component: IconCpu },
  { key: 'analysis', component: IconChartDots },
  { key: 'language', component: IconLanguage },
  { key: 'book', component: IconBook2 },
  { key: 'economics', component: IconTrendingUp },
  { key: 'business', component: IconBriefcase },
  { key: 'law', component: IconScale },
  { key: 'medicine', component: IconStethoscope },
  { key: 'engineering', component: IconBuilding },
  { key: 'art', component: IconPalette },
  { key: 'school', component: IconSchool },
] as const

export type SubjectIconKey = (typeof subjectIconOptions)[number]['key']

const iconComponents: Record<SubjectIconKey, Component> = {
  // 16 大大学学科核心语义键
  math: IconMathFunction,
  code: IconTerminal2,
  physics: IconAtom,
  chemistry: IconFlask,
  biology: IconDna,
  computer: IconCpu,
  analysis: IconChartDots,
  language: IconLanguage,
  book: IconBook2,
  economics: IconTrendingUp,
  business: IconBriefcase,
  law: IconScale,
  medicine: IconStethoscope,
  engineering: IconBuilding,
  art: IconPalette,
  school: IconSchool
}

export const isSubjectIconKey = (icon?: string | null): icon is SubjectIconKey => {
  const value = icon?.trim()
  return !!value && Object.hasOwn(iconComponents, value)
}

export const getSubjectIconComponent = (icon?: string | null): Component => {
  const value = icon?.trim()
  return value && isSubjectIconKey(value) ? iconComponents[value] : iconComponents.book
}
