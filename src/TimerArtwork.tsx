import { memo, useId } from 'react'

export type TimerPose = 'idle' | 'running' | 'paused' | 'saved'
type Props = { pose: TimerPose }

const ink = '#181512'
const cream = '#fffdf6'

function BearFace() {
  return (
    <g stroke={ink} strokeWidth="2.6" fill={ink}>
      <path stroke="none" d="M-10 0c0-2.6 4.4-2.9 4.4-.1 0 2.4-4.2 2.7-4.4.1M5.6 0c0-2.7 4.2-2.6 4.2 0S5.6 2.6 5.6 0" />
      <path stroke="none" d="M-2.9 10.4c-.8-2.4 6.6-2.5 5.8-.1L.8 13h-2Z" />
      <path d="M0 11v2c.1 4-6.4 4.9-7 1m7-1c0 3.7 5.2 5.1 6.8 1" fill="none" />
    </g>
  )
}

function Bear() {
  return (
    <g fill={cream} stroke={ink} strokeWidth="2.8">
      <path d="M26 13C19 8 25-1 31 3q5 3 2 9M57 17c2-10 15-6 9 3l-2 2M49 84c2 11 15 6 10-2l-3-2" />
      <path d="M11 54C1 40 12 16 29 12c9-2 24-1 33 8 13 12 12 29-.4 39l-2 14c-3 9-10 13-19 13 0 8-4 10-6 6-2 4-6 2-7-6-10-2-17-6-20-14" />
      <path d="M12 54C6 53 5 68 10 70s4-6 3-8M34 92l-.5-6" />
      <path d="M61 59c6 1 10-4 14-2s1 11-12 12" />
      <g transform="translate(44 30) rotate(13) scale(.9)">
        <BearFace />
      </g>
    </g>
  )
}

function BearWave() {
  return (
    <g fill={cream} stroke={ink} strokeWidth="3">
      <path d="M14 17C1 10 16-3 21 13m33-2C59-3 73 8 62 16" />
      <path d="M10 75V63C-5 49 1 16 30 10c39-8 56 32 39 53v12" />
      <g transform="translate(39 33) scale(1.02)">
        <BearFace />
      </g>
      <g className="bear-paw">
        <path d="M55 72c-6 0-8-8-2-11-3-11 4-11 5-2 2-11 9-8 6 2 5 3 4 10 0 11" />
        <path d="M55 64c4-.3 4 3.6 1 4" fill="none" strokeWidth="2" />
      </g>
      <path d="M5 75h68" strokeWidth="2.5" />
      <path d="M70 47l3-3m0 8 4-1" stroke="#f59937" />
    </g>
  )
}

// Work in the plush toy’s own coordinates. The two shoulders, roof and belly
// share one edge so there is no seam behind the face or above the wheels.
const body = 'M253 554C259 480 282 405 348 358C370 328 426 314 489 314C558 314 615 324 646 343C706 378 724 449 746 558C831 575 855 608 876 689C906 817 845 910 717 913Q516 917 296 916C170 909 114 825 141 698C155 623 174 573 253 554Z'

function BearCar({ parked }: { parked: boolean }) {
  const id = useId()
  const paint = (name: string) => 'url(#' + id + name + ')'
  return (
    <g>
      <defs>
        <radialGradient id={id + 'plush'} cx=".49" cy=".38" r=".64">
          <stop stopColor="#fff" />
          <stop offset=".64" stopColor="#f6f6f5" />
          <stop offset=".9" stopColor="#ebebeb" />
          <stop offset="1" stopColor="#d9dadd" />
        </radialGradient>
        <radialGradient id={id + 'nap'} cx=".5" cy=".24" r=".75">
          <stop stopColor="#fefefe" />
          <stop offset=".78" stopColor="#f1f1f1" />
          <stop offset="1" stopColor="#e2e2e2" />
        </radialGradient>
        <radialGradient id={id + 'shade'}>
          <stop stopColor="#464448" stopOpacity=".32" />
          <stop offset="1" stopColor="#464448" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id + 'felt'} cx=".43" cy=".59" r=".65">
          <stop stopColor="#676668" />
          <stop offset=".82" stopColor="#59585a" />
          <stop offset="1" stopColor="#454448" />
        </radialGradient>
        <filter id={id + 'wool'} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency=".16 .25" numOctaves="3" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <pattern id={id + 'fibres'} width="64" height="64" patternUnits="userSpaceOnUse">
          <rect width="64" height="64" filter={paint('wool')} />
        </pattern>
      </defs>
      <path className="plush-edge" d={body} fill={paint('plush')} stroke="#aaabb0" strokeWidth="8" />
      <path d={body} fill={paint('fibres')} opacity=".075" />
      {[396, 591].map((x, i) => (
        <g key={x} transform={`translate(${x} 348) rotate(${i ? 14 : -14})`}>
          <ellipse cy="32" rx="72" ry="28" fill={paint('shade')} opacity=".45" />
          <path d="M-51 17C-57-68 51-72 51 14Q50 39 24 36Q0 33-23 39Q-48 43-51 17" fill={paint('nap')} />
          <path className="plush-edge" d="M-51 12C-57-68 51-72 51 9" stroke="#b5b6ba" strokeWidth="7" fill="none" />
        </g>
      ))}
      <g className="plush-face" fill="#232225" stroke="#232225" strokeWidth="13">
        {parked ? (
          <path d="M364 522q14 16 31 0m59 0q14 16 31 0" fill="none" />
        ) : (
          <g stroke="none">
            <circle cx="380" cy="522" r="13" />
            <circle cx="469" cy="522" r="13" />
          </g>
        )}
        <path d="M411 579Q406 565 424 565Q443 565 437 579L430 595H418Z" stroke="none" />
        <path d="M424 586V595C422 620 391 620 384 602M424 595C426 619 457 620 465 602" fill="none" />
      </g>
      {[350, 660].map(x => (
        <g key={x} transform={`translate(${x} 867)`}>
          <ellipse cy="-31" rx="102" ry="88" fill={paint('shade')} />
          <circle r="74" fill={paint('felt')} />
          <circle className="bear-wheel" r="74" fill={paint('fibres')} opacity=".55" />
          <circle cy="2" r="25" fill="#a3a3a5" />
          <circle cy="2" r="17" fill="#fbfbfa" />
        </g>
      ))}
    </g>
  )
}

const sky = '#5ecae8'
const stripe = '#42a9ce'

function CapooIdle() {
  return (
    <g strokeWidth="2.45">
      <path d="M41 73q5 12 10 0" />
      <path d="M12 27C19 12 29-6 42 14l9-.3C71-6 73 5 78 23c10 5 19 4 21 10 3 9 1 26-9 39l-6 1-6 1-7-.6-6 .6-8 .5C45 76 30 74 20 71 0 62-5 45 12 27Z" />
      <path d="M12 27C23 16 43 10 60 15M78 23l1 6" fill="none" />
      <path d="M82 27l.8 2m5 0 .7 1.6" stroke={stripe} strokeWidth="3.5" />
      <path d="M27 71Q40 65 56 73q-10 2-29-2" fill="white" stroke="none" />
      <ellipse cx="12" cy="42" rx="4.6" ry="6" transform="rotate(12 12 42)" fill="currentColor" stroke="none" />
      <ellipse cx="64" cy="41" rx="4.9" ry="6.2" fill="currentColor" stroke="none" />
      <path d="M29 42q2 6 8 0c1-2 5 6 11-1" fill="none" />
      <path d="M19 70q6 11 10 2l-3-.8M57 74q3 10 9-.4M68 73.7q3 9 7 0M84 72.8q4 8 6-1" />
    </g>
  )
}

function CapooReading({ resting }: { resting: boolean }) {
  return (
    <g strokeWidth="4.5">
      <g fill="#fffdf4">
        <path d="M46 151L51 165Q68 161 88 167L99 171Q117 167 137 176L162 144L151 133L80 125Z" fill="#dcb387" />
        <path d="M47 153L51 162Q77 157 96 166Q115 159 138 173L159 145L155 136" />
        <path d="M44 154Q58 134 72 125Q96 121 118 134Q135 130 160 143L137 169Q114 151 95 163Q72 150 44 155Z" />
        <path d="M95 162Q109 141 118 134" fill="none" />
        <path className="book-lines" d="M67 145L76 136M117 146Q125 144 139 150" fill="none" stroke="#d6c6ad" />
      </g>
      <g className="capoo-reader">
        <path d="M95 67C96 38 108 14 130 47" />
        <path d="M96 124C58 104 81 54 143 43Q159 6 182 42C200 33 205 21 215 56Q224 83 220 98C221 120 217 127 207 114L202 117Q196 144 185 126Q169 133 149 132Q126 133 111 129Z" />
        <path d="M113 127Q131 116 151 130Q132 132 113 127" fill="white" stroke="none" />
        <path d="M186 46l3 6m4-9 3 5m3-8 2 4" stroke={stripe} strokeWidth="5" />
        <path d="M142 49L147 36M176 34L182 44" fill="none" />
        {resting ? (
          <path d="M89 99q5 7 12 0m47-7q7 8 14-1M112 96q3 7 12 1q9 5 12-3" fill="none" />
        ) : (
          <>
            <path d="M92 89l9 7-10 5M159 82l-10 8 12 4" fill="none" />
            <path d="M111 92Q112 101 122 93Q134 101 137 89" fill="none" />
          </>
        )}
      </g>
      <path d="M96 123C84 141 93 146 108 132L115 128L114 113H103Z M153 126C141 147 155 147 171 131L177 130L170 114H159Z" stroke="none" />
      <path d="M96 123C84 141 93 146 108 132L115 128M153 126C141 147 155 147 171 131L177 130" />
    </g>
  )
}

function CapooWriting() {
  return (
    <g strokeWidth="2.8">
      <path d="M13 21Q31-6 40 11" />
      <path d="M12 65C-12 42 15 9 49 13C68 1 71 1 78 23Q87 28 98 32C105 36 101 65 91 75Q88 87 82 80L70 81Q63 93 59 81L34 80Q27 91 25 79Z" />
      <path d="M31 70Q46 66 56 79L33 78" fill="white" stroke="none" />
      <path d="M78 28l-1 6m8-3-.5 5m6-3v3" stroke={stripe} strokeWidth="5" />
      <ellipse cx="11" cy="39" rx="3" ry="6" transform="rotate(18 11 39)" fill="currentColor" stroke="none" />
      <ellipse cx="55" cy="38" rx="5" ry="7" fill="currentColor" stroke="none" />
      <path d="M23 39q1 6 6 1 5 5 8-1" fill="none" />
      <path d="M8 49Q19 47 30 49Q35 63 36 77L16 80Z" fill="white" />
      <path d="M9 62C1 62 4 74 12 71C18 69 15 62 9 62Z" />
      <g className="capoo-pencil">
        <path d="M33 59L38 44C40 38 48 41 45 47L37 61L34 64Z" fill="#ffd65d" />
        <path d="M55 55C49 54 43 48 41 52Q37 60 48 65" />
      </g>
    </g>
  )
}

function Capoo({ pose }: Props) {
  return (
    <g color="#30333a" fill={sky} stroke="currentColor">
      {pose === 'idle' ? <CapooIdle /> : pose === 'saved' ? <CapooWriting /> : <CapooReading resting={pose === 'paused'} />}
    </g>
  )
}

const viewBoxes = {
  bear: { idle: '0 0 80 96', running: '129 292 760 652', paused: '129 292 760 652', saved: '0 0 80 77' },
  capoo: { idle: '-2 0 106 82', running: '40 20 185 161', paused: '40 20 185 161', saved: '-1 1 105 88' },
}

export const TimerArtwork = memo(function TimerArtwork({
  skin,
  pose,
}: Props & { skin: 'bear' | 'capoo' }) {
  const cat = skin === 'capoo'
  const idle = pose === 'idle'
  const saved = pose === 'saved'
  return (
    <svg
      className="timer-art"
      viewBox={viewBoxes[skin][pose]}
      aria-hidden="true"
      focusable="false"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {cat ? <Capoo pose={pose} /> : idle ? <Bear /> : saved ? <BearWave /> : <BearCar parked={pose === 'paused'} />}
    </svg>
  )
})
