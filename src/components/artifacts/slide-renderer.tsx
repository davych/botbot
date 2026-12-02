/* eslint-disable @next/next/no-img-element -- Authorized asset responses are fetched directly from the app. */
import type { SlideSpec } from "@/shared/contracts/slides";

type Slide = SlideSpec["slides"][number];

export function SlideRenderer({ slide, theme, page, total, assetUrl }: {
  slide: Slide; theme: SlideSpec["theme"]; page: number; total: number; assetUrl: (id: string) => string;
}) {
  return <div className="slide-frame">
    <article className={"slide slide-" + theme + " layout-" + slide.layout} data-slide={page}>
      <div className="slide-index" aria-hidden="true">{String(page).padStart(2, "0")} / {String(total).padStart(2, "0")}</div>
      <div className={"slide-main" + (slide.image ? " slide-with-image" : "")} data-check="内容区">
        <div className="slide-copy" data-check="文字">
          <h1 data-check="标题">{slide.title}</h1>
          <SlideContent slide={slide} />
          {slide.sources?.length ? <ul className="slide-sources" data-check="来源" aria-label="来源">{slide.sources.map((source, index) => <li key={index}>{source}</li>)}</ul> : null}
        </div>
        {slide.image && <figure className="slide-image" data-check="图片"><img src={assetUrl(slide.image.assetId)} alt={slide.image.alt} /></figure>}
      </div>
      <div className="slide-rule" aria-hidden="true" />
    </article>
  </div>;
}

function BulletList({ items }: { items: string[] }) {
  return <ul className="slide-bullets" data-check="列表">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
}

function SlideContent({ slide }: { slide: Slide }) {
  switch (slide.layout) {
    case "cover": return <p className="slide-subtitle" data-check="副标题">{slide.subtitle}</p>;
    case "body": return <BulletList items={slide.bullets} />;
    case "columns": return <div className="slide-columns"><BulletList items={slide.left} /><BulletList items={slide.right} /></div>;
    case "metrics": return <dl className="slide-metrics" data-check="指标">{slide.metrics.map((metric, i) =>
      <div key={i}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>)}</dl>;
    case "table": return <table className="slide-table" data-check="表格">
      <thead><tr>{slide.headers.map((header, i) => <th key={i} scope="col">{header}</th>)}</tr></thead>
      <tbody>{slide.rows.map((cells, i) => <tr key={i}>{cells.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
    </table>;
    case "chart": {
      const max = Math.max(1, ...slide.bars.map(bar => bar.value));
      return <ul className="slide-chart" data-check="图表" aria-label="条形图">{slide.bars.map((bar, i) =>
        <li key={i}><span>{bar.label}</span><span className="bar-track"><i style={{ width: 100 * bar.value / max + "%" }} /></span><strong>{bar.value}</strong></li>)
      }</ul>;
    }
  }
}
