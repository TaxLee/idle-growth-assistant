import { useApp } from '../app/context'
import { ValidationPanel } from './validation/Panel'
import './validation.css'

export default function Validation() {
  const { snapshot, asOf } = useApp()
  return <ValidationPanel snapshot={snapshot} asOf={asOf} />
}
