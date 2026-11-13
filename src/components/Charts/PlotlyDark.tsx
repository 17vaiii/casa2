import React, { useEffect, useRef } from 'react';
import Plotly from 'plotly.js-dist-min';

interface PlotlyDarkProps {
  data: Plotly.Data[];
  layout?: Partial<Plotly.Layout>;
  height?: number;
  onClick?: (event: Readonly<Plotly.PlotMouseEvent>) => void;
}

export const PlotlyDark: React.FC<PlotlyDarkProps> = ({
  data,
  layout = {},
  height = 340,
  onClick,
}) => {
  const elRef = useRef<HTMLDivElement | null>(null);
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;

    const mergedLayout: Partial<Plotly.Layout> = {
      template: 'plotly_dark' as unknown as Plotly.Layout['template'],
      paper_bgcolor: '#0b1220',
      plot_bgcolor: '#0b1220',
      font: {
        family: 'Plus Jakarta Sans, sans-serif',
        color: '#cbd5e1',
        size: 12,
      },
      margin: { l: 56, r: 20, t: 24, b: 44 },
      height,
      ...layout,
    };

    const config: Partial<Plotly.Config> = {
      displayModeBar: false,
      responsive: true,
    };

    void Plotly.react(el, data, mergedLayout, config);

    const handleClick = (ev: Plotly.PlotMouseEvent) => {
      onClickRef.current?.(ev);
    };

    const plotlyEl = el as unknown as {
      on?: (event: string, cb: (ev: Plotly.PlotMouseEvent) => void) => void;
      removeAllListeners?: (event: string) => void;
    };

    plotlyEl.removeAllListeners?.('plotly_click');
    plotlyEl.on?.('plotly_click', handleClick);

    const observer = new ResizeObserver(() => {
      Plotly.Plots.resize(el);
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      plotlyEl.removeAllListeners?.('plotly_click');
    };
  }, [data, layout, height]);

  useEffect(() => {
    const el = elRef.current;
    return () => {
      if (el) {
        Plotly.purge(el);
      }
    };
  }, []);

  return <div ref={elRef} style={{ width: '100%', height }} />;
};
