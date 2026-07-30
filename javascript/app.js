/* ==========================================================================
   MALLA CURRICULAR INTERACTIVA — lógica de la aplicación
   Requiere datos.js (CONFIG, AREAS, GRUPOS, GRUPOS_OPCIONALES, MATERIAS)

   Ciclo de una materia:  pendiente → curso aprobado → exonerada → pendiente
   Los créditos se cuentan solo cuando la materia está EXONERADA.
   ========================================================================== */
'use strict';

/* ------------------------------ Constantes ------------------------------- */
const ESTADOS = ['sin-cursar', 'aprobada', 'exonerada'];

const ETIQUETA_ESTADO = {
    'sin-cursar': 'Pendiente',
    'aprobada':   'Curso aprobado',
    'exonerada':  'Exonerada',
};

const CLAVES = {
    datos: 'mallaCurricularData',
    tema:  'mallaCurricularTema',
    prefs: 'mallaCurricularPrefs',
};

const MAX_UNDO = 60;

/* -------------------------------- Estado --------------------------------- */
const materiasPorId = new Map();   // id -> materia
const habilitaA     = new Map();   // id -> [ids que la tienen como previa]
const nodos         = new Map();   // id -> <button>
const refsArea      = new Map();   // area -> { valor, barra, item }
const refsGrupo     = new Map();   // grupo -> { valor, barra }
const refsSemestre  = new Map();   // nro -> { meta, barra }

const app = {
    materias: {},                                   // id -> estado
    talleres: 0,
    validarPrevias: true,                           // respetar previas y desmarcar en cascada
    filtros: { texto: '', estado: 'todas', area: 'todas' },
};

const pilaDeshacer = [];
let titulosLogrados = { analista: false, ingeniero: false };

/* ==========================================================================
   UTILIDADES
   ========================================================================== */

function el(tag, attrs = {}, hijos = []) {
    const nodo = document.createElement(tag);
    for (const [clave, valor] of Object.entries(attrs)) {
        if (valor === null || valor === undefined) continue;
        if (clave === 'class') nodo.className = valor;
        else if (clave === 'text') nodo.textContent = valor;
        else nodo.setAttribute(clave, valor);
    }
    (Array.isArray(hijos) ? hijos : [hijos]).forEach(h => h && nodo.appendChild(h));
    return nodo;
}

/* Comparación tolerante a mayúsculas y tildes, para el buscador */
function normalizar(texto) {
    return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function nombreDe(id) {
    const m = materiasPorId.get(id);
    return m ? m.nombre : id;
}

function listaLegible(nombres, maximo = 3) {
    if (nombres.length <= maximo) return nombres.join(', ');
    return `${nombres.slice(0, maximo).join(', ')} y ${nombres.length - maximo} más`;
}

/* ==========================================================================
   PREVIAS
   ========================================================================== */

/* Devuelve el detalle de cada previa con su estado actual */
function evaluarPrevias(materia) {
    const detalle = [];
    materia.previas.aprobadas.forEach(id => {
        const e = app.materias[id];
        detalle.push({ id, nombre: nombreDe(id), tipo: 'curso', cumple: e === 'aprobada' || e === 'exonerada' });
    });
    materia.previas.exoneradas.forEach(id => {
        const e = app.materias[id];
        detalle.push({ id, nombre: nombreDe(id), tipo: 'examen', cumple: e === 'exonerada' });
    });
    return detalle;
}

function estaBloqueada(materia) {
    if (!app.validarPrevias) return false;
    return evaluarPrevias(materia).some(p => !p.cumple);
}

function previasFaltantes(materia) {
    return evaluarPrevias(materia)
        .filter(p => !p.cumple)
        .map(p => p.tipo === 'examen' ? `${p.nombre} (examen)` : p.nombre);
}

/* Si una materia marcada perdió sus previas, vuelve a pendiente.
   Se repite hasta estabilizar, porque desmarcar una puede bloquear a otras. */
function resolverCascada() {
    const desmarcadas = [];
    if (!app.validarPrevias) return desmarcadas;

    let seguir = true;
    while (seguir) {
        seguir = false;
        for (const materia of MATERIAS) {
            if (app.materias[materia.id] !== 'sin-cursar' && estaBloqueada(materia)) {
                app.materias[materia.id] = 'sin-cursar';
                desmarcadas.push(materia.nombre);
                seguir = true;
            }
        }
    }
    return desmarcadas;
}

/* ==========================================================================
   CONSTRUCCIÓN DE LA INTERFAZ
   ========================================================================== */

function crearTarjeta(materia) {
    const btn = el('button', {
        class: 'btn',
        id: materia.id,
        type: 'button',
        'data-id': materia.id,
        'data-area': materia.area,
        'data-estado': 'sin-cursar',
    }, [
        el('span', { class: 'btn-nombre', text: materia.nombre }),
        el('span', { class: 'btn-meta' }, [
            el('span', { class: 'btn-creditos', text: `${materia.creditos} créditos` }),
            el('span', { class: 'btn-estado' }),
        ]),
    ]);
    nodos.set(materia.id, btn);
    return btn;
}

function renderMalla() {
    const cont = document.getElementById('malla-grid');
    const semestres = [...new Set(MATERIAS.filter(m => m.semestre).map(m => m.semestre))].sort((a, b) => a - b);

    semestres.forEach(nro => {
        const meta   = el('span', { class: 'semester-meta' });
        const barra  = el('div',  { class: 'semester-bar-fill' });
        const header = el('header', { class: 'semester-header' }, [
            el('span', { class: 'semester-num', text: String(nro) }),
            el('span', { class: 'semester-title', text: 'Semestre' }),
            meta,
            el('div', { class: 'semester-bar-track' }, barra),
        ]);

        const grid = el('div', { class: 'semester-grid' });
        MATERIAS.filter(m => m.semestre === nro).forEach(m => grid.appendChild(crearTarjeta(m)));

        cont.appendChild(el('section', { class: 'semester-column', 'data-semestre': String(nro) }, [header, grid]));
        refsSemestre.set(nro, { meta, barra });
    });
}

function renderOpcionales() {
    const cont = document.getElementById('opcionales');

    GRUPOS_OPCIONALES.forEach(grupo => {
        const materias = MATERIAS.filter(m => m.grupoOpt === grupo.id);
        if (!materias.length) return;

        const fila = el('div', { class: 'row' });
        materias.forEach(m => fila.appendChild(crearTarjeta(m)));

        cont.appendChild(el('div', { class: 'opt-group' }, [
            el('div', { class: 'group-label', 'data-area': grupo.area, text: grupo.nombre }),
            fila,
        ]));
    });
}

function crearItemArea(area) {
    const info  = AREAS[area];
    const valor = el('span', { class: 'mini-valor', text: '0' });
    const cab   = el('div', { class: 'subject-item-header' }, [
        el('h4', { text: info.nombre }),
        el('div', { class: 'mini-progress' }, [
            valor,
            el('span', { class: 'mini-max', text: info.max > 0 ? `/ ${info.max}` : 'créditos' }),
        ]),
    ]);

    const item = el('div', { class: 'subject-item', 'data-area': area }, cab);
    let barra = null;
    if (info.max > 0) {
        barra = el('div', { class: 'mini-bar-fill' });
        item.appendChild(el('div', { class: 'mini-bar-track' }, barra));
    }
    refsArea.set(area, { valor, barra });
    return item;
}

function crearTarjetaGrupo(clave, ancha) {
    const info   = GRUPOS[clave];
    const areas  = Object.keys(AREAS).filter(a => AREAS[a].grupo === clave);
    const valor  = el('span', { class: 'group-valor', text: '0' });
    const barra  = el('div', { class: 'group-bar-fill' });

    const cuerpo = el('div', { class: ancha ? 'subject-grid-internal' : 'subject-list' });
    areas.forEach(a => cuerpo.appendChild(crearItemArea(a)));

    refsGrupo.set(clave, { valor, barra });

    return el('article', { class: `area-card${ancha ? ' wide-card' : ''}` }, [
        el('div', { class: 'card-header' }, [
            el('h3', { text: info.nombre }),
            el('span', { class: 'group-badge', text: `Mín. ${info.min}` }),
        ]),
        el('div', { class: 'group-total' }, [valor, el('span', { class: 'group-total-max', text: `/ ${info.min}` })]),
        el('div', { class: 'group-bar-track' }, barra),
        info.nota ? el('p', { class: 'info-text', text: info.nota }) : null,
        el('hr', { class: 'divider' }),
        cuerpo,
    ]);
}

function renderResumen() {
    const cont = document.getElementById('resumen');
    const columna = el('div', { class: 'summary-col' }, [
        crearTarjetaGrupo('basicas', false),
        crearTarjetaGrupo('complementarias', false),
    ]);
    cont.appendChild(el('div', { class: 'summary-grid' }, [columna, crearTarjetaGrupo('tecnicas', true)]));
}

function crearTarjetaTitulo(clave, titulo, descripcion, meta) {
    return el('article', { class: 'titulo-card' }, [
        el('div', { class: 'titulo-header' }, [
            el('h3', { text: titulo }),
            el('span', { class: 'badge-status', id: `estado-${clave}`, text: 'En curso' }),
        ]),
        el('p', { class: 'desc-text', text: descripcion }),
        el('div', { class: 'progress-bar-container' }, el('div', { class: 'progress-bar', id: `bar-${clave}` })),
        el('div', { class: 'progress-text' }, [
            el('span', { id: `creditos-${clave}`, text: '0' }),
            el('span', { text: ` / ${meta} créditos` }),
        ]),
        el('ul', { class: 'req-list', id: `requisitos-${clave}` }),
    ]);
}

function renderTitulos() {
    const cont = document.getElementById('titulos');
    cont.appendChild(crearTarjetaTitulo(
        'analista', 'Analista en Computación',
        'Requiere 270 créditos y mínimos específicos en Programación, Arquitectura/SO, Bases de Datos, Gestión y Talleres.',
        CONFIG.creditosAnalista));
    cont.appendChild(crearTarjetaTitulo(
        'ingeniero', 'Ingeniero en Computación',
        'Requiere 450 créditos totales respetando los mínimos de cada grupo, más el proyecto final.',
        CONFIG.creditosIngeniero));
}

function renderFiltroAreas() {
    const select = document.getElementById('filtro-area');
    Object.entries(AREAS)
        .sort((a, b) => a[1].nombre.localeCompare(b[1].nombre))
        .forEach(([id, info]) => select.appendChild(el('option', { value: id, text: info.nombre })));
}

/* ==========================================================================
   CÁLCULO Y ACTUALIZACIÓN
   ========================================================================== */

function calcularCreditos() {
    const porArea = {};
    Object.keys(AREAS).forEach(a => porArea[a] = 0);

    let total = 0;
    const conteo = { exoneradas: 0, aprobadas: 0, pendientes: 0, disponibles: 0, bloqueadas: 0 };

    MATERIAS.forEach(materia => {
        const estado = app.materias[materia.id];
        if (estado === 'exonerada') {
            total += materia.creditos;
            porArea[materia.area] += materia.creditos;
            conteo.exoneradas++;
        } else if (estado === 'aprobada') {
            conteo.aprobadas++;
        } else {
            conteo.pendientes++;
            if (estaBloqueada(materia)) conteo.bloqueadas++;
            else conteo.disponibles++;
        }
    });

    /* Los créditos manuales de talleres/pasantías van al área de Talleres */
    total += app.talleres;
    porArea.actint += app.talleres;

    const porGrupo = { basicas: 0, tecnicas: 0, complementarias: 0 };
    Object.entries(AREAS).forEach(([area, info]) => porGrupo[info.grupo] += porArea[area]);

    return { total, porArea, porGrupo, conteo };
}

function actualizarTarjetas() {
    MATERIAS.forEach(materia => {
        const btn = nodos.get(materia.id);
        const estado = app.materias[materia.id];
        const bloqueada = estado === 'sin-cursar' && estaBloqueada(materia);

        btn.dataset.estado = estado;
        btn.classList.toggle('is-bloqueada', bloqueada);
        btn.classList.toggle('is-disponible', !bloqueada && estado === 'sin-cursar');
        btn.setAttribute('aria-disabled', bloqueada ? 'true' : 'false');
        btn.setAttribute('aria-pressed', estado === 'sin-cursar' ? 'false' : 'true');
        btn.setAttribute('aria-label', `${materia.nombre}. ${materia.creditos} créditos. ${bloqueada ? 'Bloqueada, faltan previas' : ETIQUETA_ESTADO[estado]}`);

        const etiqueta = btn.querySelector('.btn-estado');
        if (bloqueada)                    etiqueta.textContent = 'Bloqueada';
        else if (estado === 'aprobada')   etiqueta.textContent = 'A examen';
        else if (estado === 'exonerada')  etiqueta.textContent = '✓ Exonerada';
        else                              etiqueta.textContent = 'Disponible';
    });
}

function actualizarSemestres() {
    refsSemestre.forEach((refs, nro) => {
        const materias = MATERIAS.filter(m => m.semestre === nro);
        const hechas = materias.filter(m => app.materias[m.id] === 'exonerada');
        const creditosTotal = materias.reduce((acc, m) => acc + m.creditos, 0);
        const creditosHechos = hechas.reduce((acc, m) => acc + m.creditos, 0);

        refs.meta.textContent = `${hechas.length}/${materias.length} materias · ${creditosHechos}/${creditosTotal} créditos`;
        refs.barra.style.width = `${creditosTotal ? (creditosHechos / creditosTotal) * 100 : 0}%`;
        refs.barra.classList.toggle('is-complete', creditosHechos === creditosTotal && creditosTotal > 0);
    });
}

function actualizarResumen({ porArea, porGrupo }) {
    refsArea.forEach((refs, area) => {
        const max = AREAS[area].max;
        refs.valor.textContent = porArea[area];
        if (refs.barra) {
            const pct = max > 0 ? Math.min((porArea[area] / max) * 100, 100) : 0;
            refs.barra.style.width = `${pct}%`;
            refs.barra.classList.toggle('is-complete', max > 0 && porArea[area] >= max);
        }
    });

    refsGrupo.forEach((refs, grupo) => {
        const min = GRUPOS[grupo].min;
        refs.valor.textContent = porGrupo[grupo];
        refs.valor.classList.toggle('is-complete', porGrupo[grupo] >= min);
        refs.barra.style.width = `${Math.min((porGrupo[grupo] / min) * 100, 100)}%`;
        refs.barra.classList.toggle('is-complete', porGrupo[grupo] >= min);
    });
}

function pintarRequisitos(contenedor, requisitos) {
    contenedor.innerHTML = '';
    requisitos.forEach(req => {
        contenedor.appendChild(el('li', {
            class: `req-item${req.actual >= req.min ? ' ok' : ''}`,
            text: `${req.label}: ${req.actual}/${req.min}`,
        }));
    });
}

function actualizarTitulos({ total, porArea, porGrupo }, silencioso) {
    /* --- Analista --- */
    const reqAnalista = CONFIG.requisitosAnalista.map(r => ({
        label: AREAS[r.area].corto, min: r.min, actual: porArea[r.area],
    }));
    const analistaOk = total >= CONFIG.creditosAnalista && reqAnalista.every(r => r.actual >= r.min);

    document.getElementById('bar-analista').style.width = `${Math.min((total / CONFIG.creditosAnalista) * 100, 100)}%`;
    document.getElementById('creditos-analista').textContent = total;
    pintarRequisitos(document.getElementById('requisitos-analista'), reqAnalista);

    /* --- Ingeniero --- */
    const reqIngeniero = Object.entries(GRUPOS).map(([clave, info]) => ({
        label: info.nombre.split(',')[0], min: info.min, actual: porGrupo[clave],
    }));
    const ingenieroOk = total >= CONFIG.creditosIngeniero && reqIngeniero.every(r => r.actual >= r.min);

    document.getElementById('bar-ingeniero').style.width = `${Math.min((total / CONFIG.creditosIngeniero) * 100, 100)}%`;
    document.getElementById('creditos-ingeniero').textContent = total;
    pintarRequisitos(document.getElementById('requisitos-ingeniero'), reqIngeniero);

    [['analista', analistaOk, 'Analista en Computación'], ['ingeniero', ingenieroOk, 'Ingeniero en Computación']]
        .forEach(([clave, cumple, nombre]) => {
            const badge = document.getElementById(`estado-${clave}`);
            badge.textContent = cumple ? '¡Completado!' : 'En curso';
            badge.className = `badge-status${cumple ? ' completado' : ''}`;

            if (cumple && !titulosLogrados[clave] && !silencioso) {
                notificar(`🎓 ¡Cumpliste los requisitos de ${nombre}!`, { tipo: 'exito', duracion: 7000 });
            }
            titulosLogrados[clave] = cumple;
        });
}

function actualizarEncabezado({ total, conteo }) {
    const pct = Math.min((total / CONFIG.creditosIngeniero) * 100, 100);

    document.getElementById('creditos-total').textContent = total;
    document.getElementById('creditos-bar-global').style.width = `${pct}%`;
    document.getElementById('stat-exoneradas').textContent = conteo.exoneradas;
    document.getElementById('stat-disponibles').textContent = conteo.disponibles;
    document.getElementById('stat-bloqueadas').textContent = conteo.bloqueadas;
    document.getElementById('stat-restantes').textContent = Math.max(CONFIG.creditosIngeniero - total, 0);
}

/* Recalcula todo y refresca la UI. Devuelve las materias desmarcadas en cascada. */
function refrescar({ silencioso = false } = {}) {
    const desmarcadas = resolverCascada();
    const totales = calcularCreditos();

    actualizarTarjetas();
    actualizarSemestres();
    actualizarResumen(totales);
    actualizarTitulos(totales, silencioso);
    actualizarEncabezado(totales);
    aplicarFiltros();

    return desmarcadas;
}

/* ==========================================================================
   INTERACCIÓN CON LAS MATERIAS
   ========================================================================== */

function instantanea() {
    return { materias: { ...app.materias }, talleres: app.talleres };
}

function apilarDeshacer() {
    pilaDeshacer.push(instantanea());
    if (pilaDeshacer.length > MAX_UNDO) pilaDeshacer.shift();
}

function deshacer() {
    if (!pilaDeshacer.length) {
        notificar('No hay nada para deshacer.');
        return;
    }
    const previo = pilaDeshacer.pop();
    app.materias = previo.materias;
    app.talleres = previo.talleres;
    actualizarContadorTalleres();
    refrescar({ silencioso: true });
    guardarProgreso();
    notificar('Cambio deshecho.');
}

function alternarMateria(id, haciaAtras) {
    const materia = materiasPorId.get(id);
    if (!materia) return;

    if (app.materias[id] === 'sin-cursar' && estaBloqueada(materia)) {
        notificar(`«${materia.nombre}» necesita: ${listaLegible(previasFaltantes(materia))}.`, { tipo: 'aviso' });
        return;
    }

    apilarDeshacer();

    const actual = ESTADOS.indexOf(app.materias[id]);
    const paso = haciaAtras ? -1 : 1;
    app.materias[id] = ESTADOS[(actual + paso + ESTADOS.length) % ESTADOS.length];

    const desmarcadas = refrescar();
    guardarProgreso();

    if (desmarcadas.length) {
        notificar(`Se desmarcaron ${desmarcadas.length} materias que dejaron de cumplir previas: ${listaLegible(desmarcadas)}.`,
            { tipo: 'aviso', duracion: 8000, accion: { label: 'Deshacer', fn: deshacer } });
    }
}

/* Resalta previas (lo que necesita) y habilitadas (lo que destraba) */
function resaltarRelaciones(id) {
    limpiarResaltado();
    const materia = materiasPorId.get(id);
    if (!materia) return;

    nodos.get(id)?.classList.add('rel-foco');
    [...materia.previas.aprobadas, ...materia.previas.exoneradas]
        .forEach(dep => nodos.get(dep)?.classList.add('rel-previa'));
    (habilitaA.get(id) || [])
        .forEach(dep => nodos.get(dep)?.classList.add('rel-habilita'));
}

function limpiarResaltado() {
    nodos.forEach(btn => btn.classList.remove('rel-foco', 'rel-previa', 'rel-habilita'));
}

/* ==========================================================================
   TOOLTIP
   ========================================================================== */

const tooltip = { nodo: null, objetivo: null };

function construirTooltip(materia) {
    const estado = app.materias[materia.id];
    const bloqueada = estado === 'sin-cursar' && estaBloqueada(materia);
    const previas = evaluarPrevias(materia);
    const habilita = (habilitaA.get(materia.id) || []).map(nombreDe);

    const hijos = [
        el('h4', { class: 'tt-titulo', text: materia.nombre }),
        el('p', { class: 'tt-meta', text:
            `${AREAS[materia.area].nombre} · ${materia.creditos} créditos · ` +
            (materia.semestre ? `Semestre ${materia.semestre}` : 'Opcional') }),
        el('span', { class: `tt-estado estado-${bloqueada ? 'bloqueada' : estado}`,
            text: bloqueada ? 'Bloqueada' : ETIQUETA_ESTADO[estado] }),
    ];

    if (previas.length) {
        const lista = el('ul', { class: 'tt-lista' });
        previas.forEach(p => lista.appendChild(el('li', {
            class: p.cumple ? 'ok' : 'falta',
            text: `${p.cumple ? '✓' : '✗'} ${p.nombre} — ${p.tipo === 'examen' ? 'examen aprobado' : 'curso aprobado'}`,
        })));
        hijos.push(el('p', { class: 'tt-subtitulo', text: 'Previas' }), lista);
    } else {
        hijos.push(el('p', { class: 'tt-subtitulo', text: 'Sin previas' }));
    }

    if (habilita.length) {
        hijos.push(
            el('p', { class: 'tt-subtitulo', text: 'Habilita' }),
            el('p', { class: 'tt-habilita', text: listaLegible(habilita, 5) }),
        );
    }

    hijos.push(el('p', { class: 'tt-ayuda', text: 'Clic: avanzar estado · Shift + clic: retroceder' }));
    return hijos;
}

function mostrarTooltip(btn) {
    const materia = materiasPorId.get(btn.dataset.id);
    if (!materia) return;

    tooltip.objetivo = btn;
    tooltip.nodo.innerHTML = '';
    construirTooltip(materia).forEach(h => tooltip.nodo.appendChild(h));
    tooltip.nodo.classList.add('visible');
    tooltip.nodo.setAttribute('aria-hidden', 'false');
    posicionarTooltip(btn);
}

function posicionarTooltip(btn) {
    const caja = btn.getBoundingClientRect();
    const tt = tooltip.nodo.getBoundingClientRect();
    const margen = 10;

    let izq = caja.left + caja.width / 2 - tt.width / 2;
    izq = Math.max(margen, Math.min(izq, window.innerWidth - tt.width - margen));

    let arriba = caja.bottom + 8;
    if (arriba + tt.height > window.innerHeight - margen) arriba = caja.top - tt.height - 8;
    if (arriba < margen) arriba = margen;

    tooltip.nodo.style.left = `${izq}px`;
    tooltip.nodo.style.top = `${arriba}px`;
}

function ocultarTooltip() {
    tooltip.objetivo = null;
    tooltip.nodo.classList.remove('visible');
    tooltip.nodo.setAttribute('aria-hidden', 'true');
}

/* ==========================================================================
   FILTROS Y BÚSQUEDA
   ========================================================================== */

function coincideFiltro(materia) {
    const { texto, estado, area } = app.filtros;

    if (texto && !normalizar(materia.nombre).includes(texto)) return false;
    if (area !== 'todas' && materia.area !== area) return false;

    const actual = app.materias[materia.id];
    switch (estado) {
        case 'disponible': return actual === 'sin-cursar' && !estaBloqueada(materia);
        case 'bloqueada':  return actual === 'sin-cursar' && estaBloqueada(materia);
        case 'aprobada':   return actual === 'aprobada';
        case 'exonerada':  return actual === 'exonerada';
        default:           return true;
    }
}

function aplicarFiltros() {
    let visibles = 0;

    MATERIAS.forEach(materia => {
        const visible = coincideFiltro(materia);
        nodos.get(materia.id).classList.toggle('is-oculta', !visible);
        if (visible) visibles++;
    });

    document.querySelectorAll('.semester-column, .opt-group').forEach(cont => {
        cont.classList.toggle('is-oculta', !cont.querySelector('.btn:not(.is-oculta)'));
    });

    const hayFiltro = app.filtros.texto || app.filtros.estado !== 'todas' || app.filtros.area !== 'todas';
    document.getElementById('filtro-resultado').textContent =
        hayFiltro ? `${visibles} ${visibles === 1 ? 'materia' : 'materias'}` : '';

    document.querySelectorAll('.panel-vacio').forEach(nodo => {
        const panel = nodo.parentElement;
        nodo.classList.toggle('is-oculta', !!panel.querySelector('.btn:not(.is-oculta)'));
    });
}

function setFiltroEstado(valor) {
    app.filtros.estado = valor;
    document.querySelectorAll('.chip[data-filtro]').forEach(chip => {
        chip.classList.toggle('activo', chip.dataset.filtro === valor);
        chip.setAttribute('aria-pressed', chip.dataset.filtro === valor ? 'true' : 'false');
    });
    aplicarFiltros();
    guardarPreferencias();
}

/* ==========================================================================
   TALLERES Y PASANTÍAS
   ========================================================================== */

function cambiarCreditosTaller(delta) {
    const nuevo = app.talleres + delta;
    if (nuevo < 0 || nuevo > CONFIG.maxCreditosTalleres) return;

    apilarDeshacer();
    app.talleres = nuevo;
    actualizarContadorTalleres();
    refrescar();
    guardarProgreso();
}

function actualizarContadorTalleres() {
    const display = document.getElementById('displayTaller');
    display.textContent = app.talleres;
    display.classList.toggle('is-complete', app.talleres === CONFIG.maxCreditosTalleres);
    document.getElementById('taller-bar').style.width = `${(app.talleres / CONFIG.maxCreditosTalleres) * 100}%`;
}

/* ==========================================================================
   PERSISTENCIA
   ========================================================================== */

function guardarProgreso() {
    try {
        localStorage.setItem(CLAVES.datos, JSON.stringify({
            version: 2,
            materias: app.materias,
            talleres: app.talleres,
        }));
    } catch (e) {
        console.warn('No se pudo guardar el progreso', e);
    }
}

function aplicarDatos(datos) {
    if (!datos || typeof datos !== 'object') return 0;
    let aplicadas = 0;

    if (datos.materias && typeof datos.materias === 'object') {
        for (const [idOriginal, estado] of Object.entries(datos.materias)) {
            const id = IDS_MIGRADOS[idOriginal] || idOriginal;
            if (materiasPorId.has(id) && ESTADOS.includes(estado)) {
                app.materias[id] = estado;
                aplicadas++;
            }
        }
    }
    if (typeof datos.talleres === 'number') {
        app.talleres = Math.max(0, Math.min(CONFIG.maxCreditosTalleres, Math.round(datos.talleres)));
    }
    return aplicadas;
}

function cargarProgreso() {
    try {
        const guardado = localStorage.getItem(CLAVES.datos);
        if (guardado) aplicarDatos(JSON.parse(guardado));
    } catch (e) {
        console.warn('No se pudo leer el progreso guardado', e);
    }
    actualizarContadorTalleres();
}

function guardarPreferencias() {
    try {
        localStorage.setItem(CLAVES.prefs, JSON.stringify({
            validarPrevias: app.validarPrevias,
            filtros: app.filtros,
        }));
    } catch (e) { /* almacenamiento no disponible */ }
}

function cargarPreferencias() {
    try {
        const prefs = JSON.parse(localStorage.getItem(CLAVES.prefs) || '{}');
        if (typeof prefs.validarPrevias === 'boolean') app.validarPrevias = prefs.validarPrevias;
        if (prefs.filtros) {
            app.filtros.estado = prefs.filtros.estado || 'todas';
            app.filtros.area = prefs.filtros.area || 'todas';
        }
    } catch (e) { /* preferencias corruptas: se usan las de fábrica */ }

    document.getElementById('switch-previas').checked = app.validarPrevias;
    document.getElementById('filtro-area').value = app.filtros.area;
    setFiltroEstado(app.filtros.estado);
}

/* ==========================================================================
   ACCIONES: ejemplo, reinicio, exportar, importar
   ========================================================================== */

function cargarDatosEjemplo() {
    if (!confirm('Esto reemplaza tu progreso actual por un ejemplo. ¿Seguir?')) return;

    apilarDeshacer();
    MATERIAS.forEach(m => app.materias[m.id] = 'sin-cursar');
    EJEMPLO_EXONERADAS.forEach(id => { if (materiasPorId.has(id)) app.materias[id] = 'exonerada'; });
    app.talleres = EJEMPLO_TALLERES;

    actualizarContadorTalleres();
    refrescar({ silencioso: true });
    guardarProgreso();
    notificar('Datos de ejemplo cargados.', { accion: { label: 'Deshacer', fn: deshacer } });
}

function reiniciarProgreso() {
    if (!confirm('Se van a borrar todas las materias marcadas y los créditos de talleres. ¿Seguir?')) return;

    apilarDeshacer();
    MATERIAS.forEach(m => app.materias[m.id] = 'sin-cursar');
    app.talleres = 0;

    actualizarContadorTalleres();
    refrescar({ silencioso: true });
    guardarProgreso();
    notificar('Progreso reiniciado.', { accion: { label: 'Deshacer', fn: deshacer } });
}

function exportarProgreso() {
    const datos = { version: 2, exportado: new Date().toISOString(), materias: app.materias, talleres: app.talleres };
    const url = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
    const enlace = el('a', { href: url, download: `malla-progreso-${new Date().toISOString().slice(0, 10)}.json` });

    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(url);
    notificar('Progreso exportado.');
}

function importarProgreso(archivo) {
    const lector = new FileReader();
    lector.onload = () => {
        try {
            const datos = JSON.parse(lector.result);
            apilarDeshacer();
            MATERIAS.forEach(m => app.materias[m.id] = 'sin-cursar');
            const aplicadas = aplicarDatos(datos);

            actualizarContadorTalleres();
            refrescar({ silencioso: true });
            guardarProgreso();
            notificar(`Se importaron ${aplicadas} materias.`, { accion: { label: 'Deshacer', fn: deshacer } });
        } catch (e) {
            notificar('El archivo no tiene un formato válido.', { tipo: 'aviso' });
        }
    };
    lector.readAsText(archivo);
}

/* ==========================================================================
   NOTIFICACIONES
   ========================================================================== */

function notificar(mensaje, { tipo = 'info', duracion = 4500, accion = null } = {}) {
    const pila = document.getElementById('toasts');
    const toast = el('div', { class: `toast toast-${tipo}`, role: 'status' },
        el('span', { class: 'toast-msg', text: mensaje }));

    const cerrar = () => {
        toast.classList.add('saliendo');
        setTimeout(() => toast.remove(), 200);
    };

    if (accion) {
        const btn = el('button', { class: 'toast-accion', type: 'button', text: accion.label });
        btn.addEventListener('click', () => { accion.fn(); cerrar(); });
        toast.appendChild(btn);
    }

    const cerrarBtn = el('button', { class: 'toast-cerrar', type: 'button', 'aria-label': 'Cerrar aviso', text: '×' });
    cerrarBtn.addEventListener('click', cerrar);
    toast.appendChild(cerrarBtn);

    pila.appendChild(toast);
    setTimeout(cerrar, duracion);
}

/* ==========================================================================
   TEMA CLARO / OSCURO
   ========================================================================== */

function aplicarTema(tema) {
    document.documentElement.setAttribute('data-theme', tema);
    try { localStorage.setItem(CLAVES.tema, tema); } catch (e) { /* ignorar */ }
    const boton = document.getElementById('theme-toggle');
    if (boton) boton.setAttribute('aria-label', tema === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro');
}

function inicializarTema() {
    let tema;
    try { tema = localStorage.getItem(CLAVES.tema); } catch (e) { tema = null; }
    if (!tema) tema = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    aplicarTema(tema);
}

/* ==========================================================================
   EVENTOS
   ========================================================================== */

function conectarEventos() {
    /* --- Tarjetas de materia (delegación) --- */
    document.addEventListener('click', evento => {
        const btn = evento.target.closest('.btn');
        if (!btn) return;
        alternarMateria(btn.dataset.id, evento.shiftKey);
        /* El tooltip visible queda desactualizado tras cambiar el estado */
        if (tooltip.objetivo === btn) mostrarTooltip(btn);
    });

    /* En pantallas táctiles no hay "pointerout": cerramos al tocar afuera */
    document.addEventListener('pointerdown', evento => {
        if (!evento.target.closest('.btn')) { ocultarTooltip(); limpiarResaltado(); }
    });

    document.addEventListener('pointerover', evento => {
        const btn = evento.target.closest('.btn');
        if (btn && btn !== tooltip.objetivo) {
            mostrarTooltip(btn);
            resaltarRelaciones(btn.dataset.id);
        }
    });

    document.addEventListener('pointerout', evento => {
        const btn = evento.target.closest('.btn');
        if (btn && !btn.contains(evento.relatedTarget)) {
            ocultarTooltip();
            limpiarResaltado();
        }
    });

    document.addEventListener('focusin', evento => {
        const btn = evento.target.closest('.btn');
        if (btn) { mostrarTooltip(btn); resaltarRelaciones(btn.dataset.id); }
    });

    document.addEventListener('focusout', evento => {
        if (evento.target.closest('.btn')) { ocultarTooltip(); limpiarResaltado(); }
    });

    window.addEventListener('scroll', () => { if (tooltip.objetivo) posicionarTooltip(tooltip.objetivo); }, { passive: true });
    window.addEventListener('resize', () => { if (tooltip.objetivo) posicionarTooltip(tooltip.objetivo); });

    /* --- Buscador y filtros --- */
    const buscador = document.getElementById('buscador');
    buscador.addEventListener('input', () => {
        app.filtros.texto = normalizar(buscador.value);
        document.getElementById('limpiar-busqueda').hidden = !buscador.value;
        aplicarFiltros();
    });

    document.getElementById('limpiar-busqueda').addEventListener('click', () => {
        buscador.value = '';
        app.filtros.texto = '';
        document.getElementById('limpiar-busqueda').hidden = true;
        aplicarFiltros();
        buscador.focus();
    });

    document.querySelectorAll('.chip[data-filtro]').forEach(chip => {
        chip.addEventListener('click', () => setFiltroEstado(chip.dataset.filtro));
    });

    document.getElementById('filtro-area').addEventListener('change', evento => {
        app.filtros.area = evento.target.value;
        aplicarFiltros();
        guardarPreferencias();
    });

    document.getElementById('switch-previas').addEventListener('change', evento => {
        app.validarPrevias = evento.target.checked;
        refrescar({ silencioso: true });
        guardarPreferencias();
        notificar(app.validarPrevias
            ? 'Validación de previas activada.'
            : 'Validación desactivada: podés marcar cualquier materia.');
    });

    /* --- Acciones --- */
    document.getElementById('accion-ejemplo').addEventListener('click', cargarDatosEjemplo);
    document.getElementById('accion-reiniciar').addEventListener('click', reiniciarProgreso);
    document.getElementById('accion-exportar').addEventListener('click', exportarProgreso);
    document.getElementById('accion-deshacer').addEventListener('click', deshacer);

    const inputArchivo = document.getElementById('import-file');
    document.getElementById('accion-importar').addEventListener('click', () => inputArchivo.click());
    inputArchivo.addEventListener('change', () => {
        if (inputArchivo.files[0]) importarProgreso(inputArchivo.files[0]);
        inputArchivo.value = '';
    });

    /* --- Talleres --- */
    document.getElementById('taller-menos').addEventListener('click', () => cambiarCreditosTaller(-1));
    document.getElementById('taller-mas').addEventListener('click', () => cambiarCreditosTaller(1));

    /* --- Tema --- */
    document.getElementById('theme-toggle').addEventListener('click', () => {
        aplicarTema(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    });

    /* --- Atajos de teclado --- */
    document.addEventListener('keydown', evento => {
        const escribiendo = ['INPUT', 'SELECT', 'TEXTAREA'].includes(evento.target.tagName);

        if ((evento.ctrlKey || evento.metaKey) && evento.key.toLowerCase() === 'z') {
            evento.preventDefault();
            deshacer();
        } else if (evento.key === '/' && !escribiendo) {
            evento.preventDefault();
            buscador.focus();
        } else if (evento.key === 'Escape') {
            ocultarTooltip();
            if (evento.target === buscador) {
                buscador.value = '';
                app.filtros.texto = '';
                document.getElementById('limpiar-busqueda').hidden = true;
                aplicarFiltros();
            }
        }
    });
}

/* ==========================================================================
   ARRANQUE
   ========================================================================== */

function iniciar() {
    /* Índices: materias por id, previas normalizadas y relación inversa */
    MATERIAS.forEach(materia => {
        materia.previas = materia.previas || {};
        materia.previas.aprobadas = materia.previas.aprobadas || [];
        materia.previas.exoneradas = materia.previas.exoneradas || [];
        materiasPorId.set(materia.id, materia);
        app.materias[materia.id] = 'sin-cursar';
    });

    MATERIAS.forEach(materia => {
        [...materia.previas.aprobadas, ...materia.previas.exoneradas].forEach(dep => {
            if (!habilitaA.has(dep)) habilitaA.set(dep, []);
            habilitaA.get(dep).push(materia.id);
        });
    });

    tooltip.nodo = document.getElementById('tooltip');

    inicializarTema();
    renderMalla();
    renderOpcionales();
    renderResumen();
    renderTitulos();
    renderFiltroAreas();
    conectarEventos();
    cargarProgreso();
    cargarPreferencias();
    refrescar({ silencioso: true });
}

document.addEventListener('DOMContentLoaded', iniciar);

/* API mínima para usar desde la consola */
window.malla = {
    estado: app,
    cargarDatosEjemplo,
    reiniciarProgreso,
    exportarProgreso,
    deshacer,
};
