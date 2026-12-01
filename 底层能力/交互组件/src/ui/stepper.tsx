import type { ComponentType, CSSProperties, ReactNode } from 'react'
import RawStepper, { Step as RawStep } from '../bits/Components/Stepper/Stepper.jsx'

export const Stepper = RawStepper as ComponentType<{ children: ReactNode; step: number; onStepChange?: (step:number)=>void; showFooter?: boolean; linear?: boolean; frame?: boolean; theme?: string; width?: string | number; className?: string; style?: CSSProperties }>
export const Step = RawStep as ComponentType<{ children: ReactNode; title?: string }>
