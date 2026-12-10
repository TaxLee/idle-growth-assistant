import calculator from 'bootstrap-icons/icons/calculator.svg'
import overview from 'bootstrap-icons/icons/grid-1x2.svg'
import records from 'bootstrap-icons/icons/card-list.svg'
import forecast from 'bootstrap-icons/icons/graph-up-arrow.svg'
import guides from 'bootstrap-icons/icons/book.svg'
import settings from 'bootstrap-icons/icons/gear.svg'
import palette from 'bootstrap-icons/icons/palette.svg'
import plus from 'bootstrap-icons/icons/plus-lg.svg'
import arrow from 'bootstrap-icons/icons/arrow-right.svg'
import upload from 'bootstrap-icons/icons/upload.svg'
import storage from 'bootstrap-icons/icons/hdd.svg'
import clock from 'bootstrap-icons/icons/clock-history.svg'

const icons = {
  calculator,
  overview,
  records,
  forecast,
  guides,
  settings,
  plus,
  palette,
  arrow,
  upload,
  storage,
  clock,
}
export type IconName = keyof typeof icons

export function Icon({ name }: { name: IconName }) {
  return (
    <span
      aria-hidden="true"
      className="ui-icon"
      style={{ maskImage: `url("${icons[name]}")` }}
    />
  )
}
