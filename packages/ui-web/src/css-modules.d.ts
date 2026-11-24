// CSS modules resolve to a class-name map (Next provides this in the app; the package declares it
// for its own type check).
declare module '*.module.css' {
  const classes: { readonly [key: string]: string };
  export default classes;
}
