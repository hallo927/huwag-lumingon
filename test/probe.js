// test only: measures what each browser really plays, without changing it
(()=>{const c=AudioNode.prototype.connect;window.__an=[];AudioNode.prototype.connect=function(d,...r){if(d instanceof AudioDestinationNode){const a=new AnalyserNode(this.context,{fftSize:2048});c.call(this,a);window.__an.push(a);}return c.call(this,d,...r)};
window.__pk=()=>window.__an.map(a=>{const b=new Float32Array(2048);a.getFloatTimeDomainData(b);return Math.max(...b.map(Math.abs))});})();
