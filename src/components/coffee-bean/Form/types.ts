import type { CoffeeBean, BlendComponent } from '@/types/app';

export type { CoffeeBean, BlendComponent };

export type ExtendedCoffeeBean = CoffeeBean;

export type CoffeeBeanFormInput =
  | CoffeeBean
  | (Omit<CoffeeBean, 'id' | 'timestamp'> & { id?: never; timestamp?: never });

export interface BeanRecognition {
  bean: CoffeeBeanFormInput;
  image?: string;
}

export type Step = 'basic' | 'detail' | 'flavor';

export interface StepConfig {
  id: Step;
  label: string;
}
