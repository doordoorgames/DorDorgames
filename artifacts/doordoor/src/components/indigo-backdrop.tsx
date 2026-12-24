/* The page ground: one ready-made indigo picture, with the logo engraved twice behind everything. */
export function IndigoBackdrop() {
  return (
    <div className="ib-bg" aria-hidden="true">
      <div className="ib-emb">
        <div className="ib-mark">
          <i />
        </div>
        <div className="ib-mark">
          <i />
        </div>
      </div>
    </div>
  );
}
