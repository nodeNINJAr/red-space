import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { clsx } from 'clsx'
import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import { twMerge } from 'tailwind-merge'

const buttonVariants = cva('button inline-flex items-center justify-center gap-2', {
  variants: {
    variant: { ghost: 'button-ghost', primary: 'button-primary', outline: 'button-outline' },
    size: { default: '', icon: 'button-icon' },
  },
  defaultVariants: { variant: 'ghost', size: 'default' },
})

type Props = ComponentPropsWithoutRef<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  { asChild, className, variant, size, type = 'button', ...props }, ref,
) {
  const Component = asChild ? Slot : 'button'
  return <Component ref={ref} type={asChild ? undefined : type} className={twMerge(clsx(buttonVariants({ variant, size }), className))} {...props} />
})
