'use strict';

function extractListReference(js, ast, sha) {
  function assignment(name, contains) {
    const matches=ast.program.body.filter(node=>node.type==='ExpressionStatement'&&
      node.expression.type==='AssignmentExpression'&&node.expression.left.name===name&&
      js.slice(node.start,node.end).includes(contains));
    if(matches.length!==1)throw Error('B4 : déclaration de liste ambiguë '+name);
    return js.slice(matches[0].start,matches[0].end);
  }
  function once(value,before,after) {
    if(value.split(before).length!==2)throw Error('B4 : ancre de liste ambiguë '+before);
    return value.replace(before,after);
  }

  const tableSource=assignment('table','rowsCurrent=rows;colsCurrent=cols;');
  let table=once(tableSource,'table=function(cols,rows){rowsCurrent=rows;colsCurrent=cols;','function listTable(cols,rows){');
  table=once(table,' data-open data-index="${i}" class="${selectedIndex===i?\'selected-row\':\'\'}" onclick="detail(${i})"','');
  table=once(table,
    '<button class="open-row" onclick="event.stopPropagation();detail(${i})">Ouvrir ↗</button>',
    "${E.canOpen(i)?`<button class=\"open-row\" data-b4-open=\"${i}\">Ouvrir ↗</button>`:'—'}");
  const render=assignment('render','id="list-search"');
  const toolbarSource=render.match(/<div class="toolbar"><input id="list-search"[^<]+<span id="match-count" class="muted"><\/span><\/div>/)?.[0];
  if(!toolbarSource)throw Error('B4 : recherche absente de la référence');
  const toolbar=once(once(toolbarSource,'type="search"','type="search" value="${esc(E.search||\'\')}" maxlength="120"'),
    'class="muted"></span>','class="muted" aria-live="polite">${esc(E.countLabel||\'\')}</span>');
  if(/\sonclick=|rowsCurrent|colsCurrent|selectedIndex/.test(table))throw Error('B4 : action prototype restante');
  return {
    code:table+'\nfunction searchToolbar(){return `'+toolbar+'`;}\n',
    statements:[{selector:'expr:table=list',sha256:sha(tableSource)},{selector:'fragment:render/list-search',sha256:sha(toolbarSource)}]
  };
}

module.exports={extractListReference};
