
/* ==================================================
   ESKUAL UDALERRIAK
   Application principale
================================================== */

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

/* --------------------------------------------------
   TERRITOIRES
-------------------------------------------------- */

const scopes = [
  {id:'araba',name:'Araba',territories:['Araba']},
  {id:'bizkaia',name:'Bizkaia',territories:['Bizkaia']},
  {id:'gipuzkoa',name:'Gipuzkoa',territories:['Gipuzkoa']},
  {id:'nafarroa',name:'Nafarroa Garaia',territories:['Nafarroa']},
  {id:'lapurdi',name:'Lapurdi',territories:['Lapurdi']},
  {id:'baxe',name:'Baxe-Nafarroa',territories:['Baxe-Nafarroa']},
  {id:'zuberoa',name:'Zuberoa',territories:['Zuberoa']},
  {id:'eae',name:'EAE',territories:['Araba','Bizkaia','Gipuzkoa']},
  {id:'iparralde',name:'Iparralde',territories:['Lapurdi','Baxe-Nafarroa','Zuberoa']},
  {
    id:'whole',
    name:'Euskal Herria osoa',
    territories:[
      'Nafarroa','Araba','Bizkaia','Gipuzkoa',
      'Lapurdi','Baxe-Nafarroa','Zuberoa'
    ]
  }
];

const modeNames = {
  write:'IDATZIZ',
  locate:'KOKAPENA',
  shape:'FORMA ETA KOKAPENA'
};

/* --------------------------------------------------
   VARIABLES
-------------------------------------------------- */

const storeKey = 'eskual-udalerriak-v1';

let data;
let mode = 'write';
let scope = scopes.at(-1);

let queue = [];
let index = 0;
let errors = 0;

let zoom = 1;
let pan = {x:0,y:0};

let mapSvg = null;
let mapped = [];
let mapGroups = new Map();
let originalViewBox = null;

let currentDone = [];
let currentFailed = [];
let reviewMode = false;

let state = loadState();

/* --------------------------------------------------
   SAUVEGARDE
-------------------------------------------------- */

function loadState(){
  try {
    return JSON.parse(localStorage.getItem(storeKey)) ||
      {progress:{},stats:{},mistakes:{}};
  } catch {
    return {progress:{},stats:{},mistakes:{}};
  }
}

function save(){
  localStorage.setItem(storeKey,JSON.stringify(state));
}

function key(){
  return `${mode}:${scope.id}`;
}

function norm(s){
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'')
    .toLocaleLowerCase('eu')
    .replace(/[’']/g,'')
    .replace(/[^a-z0-9]/g,'');
}

function answers(m){
  return [...new Set([m.name,...(m.accepted_answers || [])]
    .flatMap(a => String(a).split('/')))]
    .map(norm)
    .filter(Boolean);
}

function editDistance(a,b){
  const previous = Array.from(
    {length:b.length+1},
    (_,i)=>i
  );

  for(let i=1;i<=a.length;i++){
    let diagonal = previous[0];
    previous[0] = i;

    for(let j=1;j<=b.length;j++){
      const above = previous[j];

      previous[j] = Math.min(
        previous[j]+1,
        previous[j-1]+1,
        diagonal+(a[i-1] === b[j-1] ? 0 : 1)
      );

      diagonal = above;
    }
  }

  return previous[b.length];
}

function matchesAnswer(m,value){
  const input = norm(value);

  if(!input) return false;

  const accepted = answers(m);

  if(accepted.includes(input)) return true;

  if(input.length < 5) return false;

  return accepted.some(answer => {
    const longest = Math.max(input.length,answer.length);

    if(longest < 5) return false;

    const limit = longest >= 12 ? 2 : 1;

    return editDistance(input,answer) <= limit;
  });
}

function shuffled(a){
  const b = [...a];

  for(let i=b.length-1;i>0;i--){
    const j = Math.floor(Math.random()*(i+1));
    [b[i],b[j]] = [b[j],b[i]];
  }

  return b;
}

function getCandidates(){
  return data.municipalities.filter(m =>
    scope.territories.includes(m.territory)
  );
}

function progressObj(){
  return state.progress[key()] ||
    {queue:[],index:0,done:[],failed:[],active:false};
}

function persistProgress(){
  state.progress[key()] = {
    queue:queue.map(m => m.id),
    index,
    done:currentDone,
    failed:currentFailed,
    active:true
  };

  save();
}

/* --------------------------------------------------
   CHARGEMENT ET ASSOCIATION DE LA CARTE
-------------------------------------------------- */

async function loadMap(){
  const response = await fetch('Euskal_Herria_municipalities.svg');

  if(!response.ok){
    throw new Error('Impossible de charger le fichier SVG.');
  }

  const txt = await response.text();
  const doc = new DOMParser().parseFromString(txt,'image/svg+xml');

  if(doc.querySelector('parsererror')){
    throw new Error('Fichier SVG invalide.');
  }

  mapSvg = doc.documentElement;
  originalViewBox = mapSvg.getAttribute('viewBox');

  mapSvg.removeAttribute('width');
  mapSvg.removeAttribute('height');
  mapSvg.setAttribute('preserveAspectRatio','xMidYMid meet');
  mapSvg.style.width = '100%';
  mapSvg.style.height = '100%';
  mapSvg.style.display = 'block';

  $('#mapCanvas').replaceChildren(mapSvg);

  const byName = new Map();

  for(const m of data.municipalities){
    const n = norm(m.name);

    if(!byName.has(n)) byName.set(n,[]);
    byName.get(n).push(m);
  }

  const groups = [...mapSvg.querySelectorAll('g[id]')];

  mapGroups.clear();
  mapped = [];

  const uniqueGroups = [];

  // Association des noms uniques.
  for(const group of groups){
    const candidates = byName.get(norm(group.id)) || [];

    if(candidates.length !== 1) continue;

    const m = candidates[0];

    const item = {
      group,
      municipality:m,
      paths:[...group.querySelectorAll('path')]
    };

    mapGroups.set(m.id,item);
    mapped.push(m.id);
    uniqueGroups.push(item);
  }

  // Calcul du centre moyen de chaque territoire.
  const centers = {};

  for(const item of uniqueGroups){
    const territory = item.municipality.territory;
    const b = item.group.getBBox();

    if(!centers[territory]){
      centers[territory] = {x:0,y:0,n:0};
    }

    centers[territory].x += b.x+b.width/2;
    centers[territory].y += b.y+b.height/2;
    centers[territory].n++;
  }

  for(const c of Object.values(centers)){
    c.x /= c.n;
    c.y /= c.n;
  }

  // Association globale des communes homonymes.
  const duplicateNames = [...byName.entries()]
    .filter(([name,candidates]) => candidates.length > 1);

  for(const [name,candidates] of duplicateNames){
    const duplicateGroups = groups.filter(
      group => norm(group.id) === name
    );

    if(duplicateGroups.length !== candidates.length){
      console.warn('Doublon non résolu :',name);
      continue;
    }

    const positions = duplicateGroups.map(group => {
      const b = group.getBBox();

      return {
        group,
        x:b.x+b.width/2,
        y:b.y+b.height/2
      };
    });

    // Pour deux communes homonymes, on compare les deux
    // associations possibles et on retient la meilleure.
    if(candidates.length === 2){
      const [m1,m2] = candidates;
      const [p1,p2] = positions;

      const c1 = centers[m1.territory];
      const c2 = centers[m2.territory];

      if(!c1 || !c2) continue;

      const distance = (p,c) =>
        Math.hypot(p.x-c.x,p.y-c.y);

      const assignmentA =
        distance(p1,c1)+distance(p2,c2);

      const assignmentB =
        distance(p1,c2)+distance(p2,c1);

      const pairs = assignmentA <= assignmentB
        ? [[p1,m1],[p2,m2]]
        : [[p1,m2],[p2,m1]];

      for(const [p,m] of pairs){
        const item = {
          group:p.group,
          municipality:m,
          paths:[...p.group.querySelectorAll('path')]
        };

        mapGroups.set(m.id,item);
        mapped.push(m.id);
      }
    } else {
      console.warn(
        'Plus de deux communes homonymes :',
        name
      );
    }
  }

  // Ajout des identifiants aux groupes et chemins.
  for(const [id,item] of mapGroups){
    item.group.dataset.gameMuni = id;
    item.group.dataset.gameName = item.municipality.name;

    item.paths.forEach(path => {
      path.dataset.gameMuni = id;
      path.dataset.gameName = item.municipality.name;
    });
  }

  mapped = [...new Set(mapped)];

  console.log(
    'Communes associées :',
    mapped.length,
    '/',
    data.municipalities.length
  );

  console.log('Territoires reconnus :',Object.keys(centers));

  return mapped.length;
}

/* --------------------------------------------------
   AFFICHAGE DE LA CARTE SELON LE TERRITOIRE
-------------------------------------------------- */

function filterMapByScope(){
  if(!mapSvg) return;

  const visible = [];

  for(const item of mapGroups.values()){
    const show = scope.territories.includes(
      item.municipality.territory
    );

    item.group.style.display = show ? '' : 'none';

    if(show) visible.push(item);
  }

  if(scope.id === 'whole' && originalViewBox){
    mapSvg.setAttribute('viewBox',originalViewBox);
  } else if(visible.length){
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for(const item of visible){
      const b = item.group.getBBox();

      minX = Math.min(minX,b.x);
      minY = Math.min(minY,b.y);
      maxX = Math.max(maxX,b.x+b.width);
      maxY = Math.max(maxY,b.y+b.height);
    }

    const width = maxX-minX;
    const height = maxY-minY;
    const padding = Math.max(width,height)*0.045;

    mapSvg.setAttribute(
      'viewBox',
      `${minX-padding} ${minY-padding} ${width+2*padding} ${height+2*padding}`
    );
  }

  zoom = 1;
  pan = {x:0,y:0};
  applyTransform();
}

/* --------------------------------------------------
   COLORATION DES COMMUNES
-------------------------------------------------- */

function clearQuestionMarks(){
  mapSvg?.querySelectorAll('.is-target,.is-wrong')
    .forEach(el =>
      el.classList.remove('is-target','is-wrong')
    );
}

function clearAllMarks(){
  mapSvg?.querySelectorAll('.is-target,.is-correct,.is-wrong')
    .forEach(el =>
      el.classList.remove('is-target','is-correct','is-wrong')
    );
}

function paintMunicipality(id,kind){
  const item = mapGroups.get(id);

  if(!item) return;

  for(const path of item.paths){
    path.classList.remove(
      'is-target',
      'is-correct',
      'is-wrong'
    );

    path.classList.add(
      kind === 'correct' ? 'is-correct' : 'is-wrong'
    );
  }
}

function highlightTarget(m){
  clearQuestionMarks();

  if(mode !== 'shape') return;

  const item = mapGroups.get(m.id);

  if(!item) return;

  item.paths.forEach(path =>
    path.classList.add('is-target')
  );
}

function paintTarget(kind){
  const m = queue[index];

  if(m) paintMunicipality(m.id,kind);
}

function restoreCorrectAnswers(){
  clearAllMarks();

  for(const id of currentDone){
    paintMunicipality(id,'correct');
  }
}

/* --------------------------------------------------
   INITIALISATION DU JEU
-------------------------------------------------- */

async function initGame(resume=false){
  $('#home').classList.add('hidden');
  $('#stats').classList.add('hidden');
  $('#game').classList.remove('hidden');
  $('#pauseOverlay').classList.add('hidden');

  try {
    if(!mapSvg){
      $('#mapInstruction').textContent = 'Mapa kargatzen...';
      await loadMap();
    }
  } catch(e) {
    console.error(e);
    alert('Ezin izan da mapa kargatu: '+e.message);

    $('#game').classList.add('hidden');
    $('#home').classList.remove('hidden');
    return;
  }

  filterMapByScope();

  const p = progressObj();
  let candidates = getCandidates();

  if(mode !== 'write'){
    candidates = candidates.filter(m => mapped.includes(m.id));
  }

  reviewMode = false;

  if(resume && p.active && p.queue?.length){
    const byId = new Map(candidates.map(m => [m.id,m]));

    queue = p.queue.map(id => byId.get(id)).filter(Boolean);
    index = p.index || 0;
    currentDone = p.done || [];
    currentFailed = p.failed || [];

    if(index >= queue.length && mode !== 'write'){
      resume = false;
    }
  }

  if(!resume){
    queue = shuffled(candidates);
    index = 0;
    currentDone = [];
    currentFailed = [];
  }

  if(!queue.length){
    alert('Ez dago udalerririk lurralde honetan.');
    return;
  }

  errors = 0;

  $('#modeLabel').textContent = modeNames[mode];
  $('#scopeLabel').textContent = scope.name;

  $('#writeArea').classList.toggle('hidden',mode !== 'write');
  $('#mapArea').classList.remove('hidden');
  $('#shapeAnswer').classList.toggle('hidden',mode !== 'shape');
  $('#questionName').classList.add('hidden');
  $('#suggestions').innerHTML = '';

  restoreCorrectAnswers();

  if(mode === 'write'){
    $('#mapInstruction').textContent =
      'Zure aurrerapena mapan ikus dezakezu';

    $('#skipBtn').classList.add('hidden');
    $('#answer').placeholder = 'Idatzi edozein udalerri...';
    $('#answer').value = '';
    $('#feedback').textContent = '';
    $('#answer').focus();
  } else {
    $('#skipBtn').classList.remove('hidden');
    showQuestion();
  }

  updateScore();
  persistProgress();
}

/* --------------------------------------------------
   QUESTIONS
-------------------------------------------------- */

function showQuestion(){
  if(index >= queue.length){
    finishGame();
    return;
  }

  errors = 0;

  const m = queue[index];

  $('#feedback').textContent = '';
  $('#feedback').className = 'feedback';

  $('#mapFeedback').textContent = '';
  $('#mapFeedback').className = 'feedback';

  $('#shapeInput').value = '';
  $('#suggestions').innerHTML = '';

  clearQuestionMarks();

  if(mode === 'locate'){
    $('#mapInstruction').textContent = `Aurkitu: ${m.name}`;
  }

  if(mode === 'shape'){
    $('#mapInstruction').textContent = 'Zein udalerri da?';
    highlightTarget(m);
  }

  updateScore();
  persistProgress();
}

/* --------------------------------------------------
   SCORE
-------------------------------------------------- */

function updateScore(){
  const total = queue.length;
  const done = currentDone.length;

  $('#scoreText').textContent = `${done} / ${total}`;

  $('#percentText').textContent =
    `${total ? Math.round(done/total*100) : 0} %`;

  $('#remainingText').textContent =
    `${Math.max(0,total-done)} falta dira`;

  $('#progressFill').style.width =
    `${total ? done/total*100 : 0}%`;
}

/* --------------------------------------------------
   BONNES ET MAUVAISES REPONSES
-------------------------------------------------- */

function recordCorrect(m){
  if(currentDone.includes(m.id)) return;

  currentDone.push(m.id);

  delete state.mistakes[m.id];

  const s = state.stats[m.id] || {seen:0,correct:0};

  s.seen++;
  s.correct++;

  state.stats[m.id] = s;

  paintMunicipality(m.id,'correct');

  feedback('Oso ondo!','good');

  updateScore();
  persistProgress();
}

function mark(m,correct){
  if(correct){
    recordCorrect(m);
    setTimeout(nextQuestion,550);
    return;
  }

  errors++;

  currentFailed.push(m.id);
  state.mistakes[m.id] = true;

  const s = state.stats[m.id] || {seen:0,correct:0};

  s.seen++;
  state.stats[m.id] = s;

  if(errors >= 3){
    feedback(`Erantzuna: ${m.name}`,'bad');

    paintTarget('wrong');

    persistProgress();

    setTimeout(nextQuestion,1250);
    return;
  }

  feedback(`${errors}/3 — Saiatu berriro`,'bad');

  persistProgress();
}

function feedback(t,kind){
  const el = mode === 'write'
    ? $('#feedback')
    : $('#mapFeedback');

  el.textContent = t;
  el.className = 'feedback '+(kind === 'bad' ? 'bad' : '');
}

function submitAnswer(){
  if(mode === 'write'){
    submitFreeAnswer();
    return;
  }

  const m = queue[index];

  if(!m) return;

  const val = $('#shapeInput').value;

  if(matchesAnswer(m,val)){
    mark(m,true);
  } else {
    mark(m,false);
  }
}

/* --------------------------------------------------
   MODE IDATZIZ
-------------------------------------------------- */

function submitFreeAnswer(){
  const val = $('#answer').value;

  if(!norm(val)) return;

  const remaining = queue.filter(item =>
    !currentDone.includes(item.id)
  );

  // Correspondances exactes d'abord.
  let matches = remaining.filter(m =>
    answers(m).includes(norm(val))
  );

  // Sinon, recherche approximative.
  if(!matches.length){
    matches = remaining.filter(m =>
      matchesAnswer(m,val)
    );
  }

  if(matches.length !== 1){
    const alreadyFound = queue.find(item =>
      currentDone.includes(item.id) &&
      matchesAnswer(item,val)
    );

    if(alreadyFound){
      feedback(`${alreadyFound.name}: dagoeneko asmatuta!`,'bad');
    } else {
      feedback('Ez dugu udalerri hori aurkitu. Saiatu berriro.','bad');
    }

    $('#answer').select();
    return;
  }

  recordCorrect(matches[0]);

  $('#answer').value = '';
  $('#answer').focus();

  if(currentDone.length >= queue.length){
    setTimeout(finishGame,600);
  }
}

function nextQuestion(){
  index++;
  showQuestion();
}

/* --------------------------------------------------
   FIN DE PARTIE
-------------------------------------------------- */

function finishGame(){
  const p = progressObj();

  p.active = false;
  p.done = currentDone;
  p.failed = currentFailed;

  state.progress[key()] = p;

  save();

  $('#game').classList.add('hidden');
  $('#home').classList.remove('hidden');

  $('#savedHint').textContent =
    `Amaitu duzu! ${currentDone.length} / ${queue.length} udalerri asmatu dituzu.`;

  renderResume();
}

function renderResume(){
  const p = progressObj();
  const active = p.active && p.queue?.length;

  $('#resumeBtn').classList.toggle('hidden',!active);

  $('#savedHint').textContent = active
    ? `Jarraitzeko prest: ${p.done?.length || 0} / ${p.queue.length}`
    : '';
}

/* --------------------------------------------------
   STATISTIQUES
-------------------------------------------------- */

function renderStats(){
  const all = data.municipalities.length;

  const known = Object.values(state.stats)
    .filter(s => s.correct > 0).length;

  const attempted = Object.keys(state.stats).length;
  const wrong = Object.keys(state.mistakes || {}).length;

  $('#statsContent').innerHTML = `
    <div class="stat-grid">
      <div class="stat"><strong>${known}</strong><span>Udalerri asmatuta</span></div>
      <div class="stat"><strong>${attempted}</strong><span>Udalerri probatuta</span></div>
      <div class="stat"><strong>${wrong}</strong><span>Berrikustekoak</span></div>
      <div class="stat"><strong>${all}</strong><span>Guztira</span></div>
    </div>
    <p class="muted tiny">Aurrerapena nabigatzaile honetan gordetzen da.</p>
    <h3>Akatsak berrikusi</h3>
    <div>
      ${data.municipalities
        .filter(m => state.mistakes?.[m.id])
        .map(m => `<span class="review-chip">${m.name}</span>`)
        .join('')
        || '<p class="muted">Oraindik ez dago akatsik.</p>'}
    </div>
  `;
}

function showStats(){
  $('#home').classList.add('hidden');
  $('#game').classList.add('hidden');
  $('#stats').classList.remove('hidden');

  renderStats();
}

/* --------------------------------------------------
   REVISION DES ERREURS
-------------------------------------------------- */

function startReview(){
  const wrong = data.municipalities.filter(m =>
    state.mistakes?.[m.id] &&
    scope.territories.includes(m.territory) &&
    (mode === 'write' || mapped.includes(m.id))
  );

  if(!wrong.length){
    alert('Ez dago lurralde honetan berrikusteko akatsik.');
    return;
  }

  queue = shuffled(wrong);
  index = 0;
  currentDone = [];
  currentFailed = [];
  reviewMode = true;
  errors = 0;

  $('#home').classList.add('hidden');
  $('#stats').classList.add('hidden');
  $('#game').classList.remove('hidden');

  $('#modeLabel').textContent = 'ERREPASOA';
  $('#scopeLabel').textContent = scope.name;

  $('#writeArea').classList.toggle('hidden',mode !== 'write');
  $('#mapArea').classList.remove('hidden');
  $('#shapeAnswer').classList.toggle('hidden',mode !== 'shape');

  restoreCorrectAnswers();

  if(mode === 'write'){
    $('#answer').value = '';
    $('#feedback').textContent = '';
    $('#answer').focus();
    updateScore();
  } else {
    showQuestion();
  }

  persistProgress();
}

/* --------------------------------------------------
   ZOOM ET DEPLACEMENT
-------------------------------------------------- */

function setZoom(v){
  zoom = Math.max(.65,Math.min(4,v));
  applyTransform();
}

function applyTransform(){
  $('#mapCanvas').style.transform =
    `translate(${pan.x}px,${pan.y}px) scale(${zoom})`;
}

function resetMapView(){
  zoom = 1;
  pan = {x:0,y:0};
  applyTransform();
}

/* --------------------------------------------------
   INITIALISATION DE L'INTERFACE
-------------------------------------------------- */

function setup(){
  data = window.GAME_DATA;

  const sel = $('#scope');

  sel.innerHTML = scopes.map(s =>
    `<option value="${s.id}">${s.name}</option>`
  ).join('');

  sel.value = 'whole';

  // Choix du mode.
  $$('.mode-card').forEach(b => {
    b.onclick = () => {
      $$('.mode-card').forEach(x =>
        x.classList.remove('selected')
      );

      b.classList.add('selected');
      mode = b.dataset.mode;

      renderResume();
    };
  });

  // Choix du territoire.
  sel.addEventListener('change',() => {
    const selected = scopes.find(s => s.id === sel.value);

    if(!selected){
      console.error('Territoire inconnu :',sel.value);
      return;
    }

    scope = selected;

    console.log('Territoire sélectionné :',scope.name);

    renderResume();
  });

  // Boutons principaux.
  $('#startBtn').onclick = () => initGame(false);
  $('#resumeBtn').onclick = () => initGame(true);

  $('#checkBtn').onclick = submitAnswer;
  $('#shapeCheck').onclick = submitAnswer;

  // Validation avec Entrée.
  $('#answer').addEventListener('keydown',e => {
    if(e.key === 'Enter') submitAnswer();
  });

  $('#shapeInput').addEventListener('keydown',e => {
    if(e.key === 'Enter') submitAnswer();
  });

  // Suggestions uniquement dans Forma eta kokapena.
  $('#shapeInput').addEventListener('input',() => {
    const q = norm($('#shapeInput').value);

    const matches = q
      ? queue.filter(m =>
          !currentDone.includes(m.id) &&
          answers(m).some(a => a.startsWith(q))
        ).slice(0,6)
      : [];

    $('#suggestions').innerHTML = matches.map(m =>
      `<div class="suggestion" data-id="${m.id}">${m.name}</div>`
    ).join('');

    $$('.suggestion').forEach(el => {
      el.onclick = () => {
        const m = queue.find(x => x.id === el.dataset.id);

        if(m){
          $('#shapeInput').value = m.name;
        }

        $('#suggestions').innerHTML = '';
        $('#shapeInput').focus();
      };
    });
  });

  // Retour au menu.
  $('#menuBtn').onclick = () => {
    persistProgress();

    $('#game').classList.add('hidden');
    $('#home').classList.remove('hidden');

    renderResume();
  };

  // Pause.
  $('#pauseBtn').onclick = () => {
    $('#pauseOverlay').classList.remove('hidden');
    persistProgress();
  };

  $('#continueBtn').onclick = () => {
    $('#pauseOverlay').classList.add('hidden');
  };

  $('#quitBtn').onclick = () => {
    $('#pauseOverlay').classList.add('hidden');
    $('#menuBtn').click();
  };

  // Passer une commune.
  $('#skipBtn').onclick = () => {
    if(mode === 'write') return;

    if(queue[index]){
      currentFailed.push(queue[index].id);
      state.mistakes[queue[index].id] = true;

      persistProgress();
      nextQuestion();
    }
  };

  // Révision et statistiques.
  $('#reviewBtn').onclick = startReview;
  $('#statsBtn').onclick = showStats;

  $('#statsBack').onclick = () => {
    $('#stats').classList.add('hidden');
    $('#home').classList.remove('hidden');
  };

  // Zoom.
  $('#zoomIn').onclick = () => setZoom(zoom*1.2);
  $('#zoomOut').onclick = () => setZoom(zoom/1.2);
  $('#zoomReset').onclick = resetMapView;

  // Clic sur les communes dans Kokapena.
  $('#mapCanvas').addEventListener('click',e => {
    if(mode !== 'locate') return;

    const el = e.target.closest('[data-game-muni]');

    if(!el) return;

    const m = queue[index];

    if(!m) return;

    const clicked = mapGroups.get(el.dataset.gameMuni);

    if(!clicked) return;

    if(!scope.territories.includes(
      clicked.municipality.territory
    )) return;

    mark(m,el.dataset.gameMuni === m.id);
  });

  // Déplacement de la carte.
  const vp = $('#mapViewport');

  let drag = null;
  let moved = false;

  vp.addEventListener('pointerdown',e => {
    if(e.button !== 0) return;

    drag = {
      x:e.clientX-pan.x,
      y:e.clientY-pan.y,
      startX:e.clientX,
      startY:e.clientY
    };

    moved = false;
  });

  vp.addEventListener('pointermove',e => {
    if(!drag) return;

    const dx = e.clientX-drag.startX;
    const dy = e.clientY-drag.startY;

    if(Math.abs(dx)+Math.abs(dy) > 5){
      moved = true;
    }

    if(moved){
      pan = {
        x:e.clientX-drag.x,
        y:e.clientY-drag.y
      };

      applyTransform();
    }
  });

  vp.addEventListener('pointerup',() => {
    drag = null;
  });

  vp.addEventListener('pointercancel',() => {
    drag = null;
  });

  renderResume();
}

/* --------------------------------------------------
   CHARGEMENT DU JSON ET LANCEMENT
-------------------------------------------------- */

fetch('municipalites.json')
  .then(r => {
    if(!r.ok){
      throw new Error('JSON introuvable : '+r.status);
    }

    return r.json();
  })
  .then(j => {
    if(!j || !Array.isArray(j.municipalities)){
      throw new Error('Structure du fichier JSON incorrecte.');
    }

    window.GAME_DATA = j;

    try {
      setup();
    } catch(e) {
      console.error(e);

      document.body.innerHTML =
        '<pre style="padding:30px;color:red;white-space:pre-wrap">'+
        'Erreur initialisation : '+e.message+'\n'+e.stack+
        '</pre>';
    }
  })
  .catch(e => {
    console.error(e);

    document.body.innerHTML =
      '<pre style="padding:30px;color:red;white-space:pre-wrap">'+
      'Erreur chargement : '+e.message+
      '</pre>';
  });
