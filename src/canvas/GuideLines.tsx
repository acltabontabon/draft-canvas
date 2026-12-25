import { memo } from 'react';
import type { Guide } from './snapping';

/** The alignment guides a gesture shows. Memoised on the array, which `sameGuides` keeps the same
 *  until a guide is gained or lost, so the frames between draw nothing here. */
export const GuideLines = memo(function GuideLines({ guides }: { guides: readonly Guide[] }) {
  return (
    <>
      {guides.map((guide, index) => (
        <div
          key={`${guide.axis}-${index}`}
          className="dc-guide"
          data-axis={guide.axis}
          data-kind={guide.kind}
          style={
            guide.axis === 'x'
              ? {
                  transform: `translate(${guide.at}px, ${guide.from}px)`,
                  height: guide.to - guide.from,
                }
              : {
                  transform: `translate(${guide.from}px, ${guide.at}px)`,
                  width: guide.to - guide.from,
                }
          }
        >
          {guide.label !== undefined && <span className="dc-guide-label">{guide.label}</span>}
        </div>
      ))}
    </>
  );
});
