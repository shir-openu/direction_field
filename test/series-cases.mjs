// Coefficients from the Airy, Legendre and indicial recurrences, in ascending order.
export const ordinaryAiry = {
  equation:"y''+x*y=0", degree:6,
  bases:[['1','0','0','-1/6','0','0','1/180'],['0','1','0','0','-1/12','0','0']],
};
export const legendre = {
  equation:"(1-x^2)*y''-2*x*y'+6*y=0", degree:8,
  bases:[['1','0','-3','0','0','0','0','0','0'],['0','1','0','-2/3','0','-1/5','0','-4/35','0']],
};
export const frobenius = {
  equation:"2*x*y''+y'+y=0", degree:6, roots:[0,0.5],
  bases:[['1','-1','1/6','-1/90','1/2520','-1/113400','1/7484400'],
    ['1','-1/3','1/30','-1/630','1/22680','-1/1247400','1/97297200']],
};
export const besselHalf = {
  equation:"x^2*y''+x*y'+(x^2-1/4)*y=0", degree:6, roots:[-0.5,0.5],
  bases:[['1','0','-1/2','0','1/24','0','-1/720'],['1','0','-1/6','0','1/120','0','-1/5040']],
};
export function seriesAnswer(example, change) {
  const z=example.about ? '(x-'+example.about+')' : 'x';
  const formula=example.bases.map((base,j)=>{
    const terms=base.map((v,k)=>{
      if (change && change.basis===j && change.power===k) v=v==='0' ? '1/1000000' : '('+v+')*1.01';
      return v==='0' ? '' : '('+v+')'+(k ? '*'+z+'^'+k : '');
    }).filter(Boolean);
    const factor=example.roots?.[j] ? '*'+z+'^'+example.roots[j] : '';
    return 'C'+(j+1)+factor+'*('+terms.join('+')+')';
  }).join('+');
  return {has_closed_form:false,general_solution:{y_of_x_and_C:formula,series:{about:example.about || 0,through_power:example.degree}},
    particular_solution:null,singular_solutions:[]};
}
