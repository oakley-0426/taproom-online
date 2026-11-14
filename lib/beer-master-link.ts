export function beerMasterHref(beerId: string, canViewCatalog: boolean) {
  const params = new URLSearchParams({beerId});
  if (canViewCatalog) return '/catalog?' + params + '#beer-master';
  params.set('view', 'beers');
  return '/?' + params + '#beer-master';
}
