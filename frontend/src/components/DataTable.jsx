/* A scrollable table with sticky headers.

   columns: [{ key, header, num?, wrap?, render(row) }] — wrap lets long text break
   onto more lines instead of widening the table
   onRowClick: called with the row when a row is activated (click or Enter). */
export default function DataTable({
  columns,
  rows,
  onRowClick,
  rowKey = (row, index) => row.id ?? row.loan_id ?? index,
  empty = 'No records',
  caption,
}) {
  return (
    <div className="table-wrap">
      <table>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} className={col.num ? 'num' : undefined} scope="col">
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={rowKey(row, index)}
              className={onRowClick ? 'clickable' : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={
                onRowClick
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        onRowClick(row)
                      }
                    }
                  : undefined
              }
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={[col.num && 'num', col.wrap && 'wrap'].filter(Boolean).join(' ') || undefined}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {/* Outside the table, so on a phone it centres on the screen and not on a
          table wider than it (see .table-empty). */}
      {rows.length === 0 ? <p className="table-empty">{empty}</p> : null}
    </div>
  )
}
