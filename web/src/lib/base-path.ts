/** The server writes the current app's mount with a trailing slash into its entry HTML. */
export function basePath(route: string): string {
  const base =
    typeof document === 'undefined'
      ? null
      : document.querySelector('base[data-starmin]')?.getAttribute('href')
  return (base ? base.slice(0, -1) : '') + route
}
