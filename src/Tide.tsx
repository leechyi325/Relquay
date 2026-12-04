import { useEffect, useState } from 'react';

const route = 'M27 17 C 95 1, 195 1, 269 13';
/**
 * 云渡：手机与服务器隔着一片水纹，中间一道航线。有工作在进行时，小点沿航线往返；空闲时停在服务器一侧。
 * 纯装饰，不参与读屏；系统要求减少动态效果时不动。
 */
export function Tide({ moving }: { moving: boolean }) {
  const [still, setStill] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => { const media = matchMedia('(prefers-reduced-motion: reduce)'), change = () => setStill(media.matches); media.addEventListener('change', change); return () => media.removeEventListener('change', change); }, []);
  const animate = moving && !still;
  return <div className="tide" aria-hidden="true"><svg viewBox="0 0 296 56" preserveAspectRatio="xMidYMax meet">
    <g className="tide-shore"><rect x="20" y="19" width="14" height="23" rx="3.5"/><path d="M25 38h4"/></g>
    <g className="tide-shore"><rect x="258" y="15" width="22" height="8" rx="2"/><rect x="258" y="24" width="22" height="8" rx="2"/><rect x="258" y="33" width="22" height="8" rx="2"/><circle cx="263" cy="19" r=".9"/><circle cx="263" cy="28" r=".9"/><circle cx="263" cy="37" r=".9"/></g>
    <path className="tide-route" d={route}/>
    {animate ? <circle className="tide-ferry" r="3.6"><animateMotion dur="5.2s" repeatCount="indefinite" path={route} keyPoints="0;1;0" keyTimes="0;.5;1" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1"/></circle> : <circle className="tide-ferry" r="3.6" cx="269" cy="13"/>}
  </svg></div>;
}
