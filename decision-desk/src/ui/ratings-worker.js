"use strict";
// Reconstruct saved geometry off the UI thread. Only map data is supplied.
const deps = Object.create(null);
const load = async () => {
    self.require = key => deps[key.split("/").pop()];
    for(const path of ["../util/rng.js", "../engine/geo/raster.js", "../engine/geo/svg.js",
        "../engine/geo/mesh.js", "../engine/districts/layout.js", "./map-projection.js"]) {
        self.module = { exports:{} };
        await import(path);
        deps[path.split("/").pop()] = self.module.exports;
    }
};
function outline({ id, names, text, spec, key, n, assign, guide }) {
    const svg = deps["svg.js"], mesh = deps["mesh.js"], layout = deps["layout.js"];
    const {project, reduce} = deps["map-projection.js"];
    const hash = s => deps["rng.js"].hashString(s).toString(36);
    const file = svg.readCountyMap(text);
    if(!file?.viewBox || [hash(text),hash(names.join("|")),1,...(file.reading>1?[file.reading]:[])].join(".") !== key) return;
    const match = svg.matchCounties(names, file.shapes);
    const data = mesh.buildMesh({stateId:id, spec, counties:names.map(name=>({name})),
        map:{viewBox:file.viewBox, cities:file.cities, shapes:match.map(i=>file.shapes[i]?.rings || null)}});
    if(!data?.units?.length || data.units.length !== assign.length) return;
    const seats = layout.decode(assign, data.units.length);
    if(seats.some(nr => nr<0 || nr>=n)) return;
    const paths = mesh.outlines(data, unit=>seats[unit], n);
    const convert = project(data, guide, mesh, {names, viewBox:file.viewBox}, id);
    if(!convert || paths.length !== n) return;
    const overview = paths.map(path => reduce(path,convert));
    if(overview.some(d=>!d)) return;
    return {overview, paths, bounds:file.viewBox};
}
load().then(() => {
    self.onmessage = event => {
        let shape;
        try { shape = outline(event.data); } catch { /* State fallback remains available. */ }
        self.postMessage({id:event.data.id,shape});
    };
    self.postMessage({ready:true});
}).catch(()=>self.postMessage({unavailable:true}));
