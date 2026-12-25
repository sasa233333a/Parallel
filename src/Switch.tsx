import type { ComponentProps } from 'react'

type SwitchProps = Pick<ComponentProps<'input'>, 'aria-label' | 'disabled' | 'onChange' | 'checked'>

export function Switch(props: SwitchProps) {
  return <input type="checkbox" role="switch" className="switch" {...props} />
}
