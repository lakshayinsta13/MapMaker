import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export interface Wall2D {
  id: string;
  x1: number; y1: number;
  x2: number; y2: number;
  thickness: number;
  height: number;
  color?: string;
}

export type OpeningKind = 'door' | 'window';

export interface Opening2D {
  id: string;
  wallId: string;
  kind: OpeningKind;
  offset: number;
  width: number;
  bottom: number;
  height: number;
}

export interface Room2D {
  id: string;
  name: string;
  points: number[];      // [x1,y1,x2,y2,...]
  floorColor: string;    // used in 3D
}

export type ItemKind = 'bed' | 'sofa' | 'table' | 'fan' | 'cooler' | 'fridge';

export interface Item2D {
  id: string;
  kind: ItemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;  // degrees
  color: string;
}

export interface ProjectSettings {
  unit: 'px' | 'ft' | 'm';
  pxPerFoot: number;
  gridSize: number;
}

export interface PlanState {
  version: number;
  settings: ProjectSettings;
  walls: Wall2D[];
  openings: Opening2D[];
  rooms: Room2D[];
  items: Item2D[];
}
export type RoofKind = 'flat' | 'gable' | 'hip' | 'shed' | 'aFrame';

export interface Column2D {
  id: string;
  x: number;
  y: number;
  r: number;        // radius
  h: number;        // height for 3D
  color?: string;
}

export interface Stair2D {
  id: string;
  x: number;        // start position (center)
  y: number;
  w: number;        // width of stair
  l: number;        // length
  steps: number;
  rotation: number;
  color?: string;
}

export interface Roof2D {
  id: string;
  kind: RoofKind;
  points: number[];     // polygon footprint
  height: number;       // roof height or slope param
  overhang?: number;
  color?: string;
}


function uid(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function cloneState(s: PlanState): PlanState {
  return {
    version: s.version,
    settings: { ...s.settings },
    walls: s.walls.map(w => ({ ...w })),
    openings: s.openings.map(o => ({ ...o })),
    rooms: s.rooms.map(r => ({ ...r, points: [...r.points] })),
    items: s.items.map(i => ({ ...i })),
  };
}

@Injectable({ providedIn: 'root' })
export class PlanService {
  private readonly initial: PlanState = {
    version: 3,
    settings: { unit: 'px', pxPerFoot: 40, gridSize: 40 },
    walls: [],
    openings: [],
    rooms: [],
    items: [],
  };

  private _state = new BehaviorSubject<PlanState>(cloneState(this.initial));
  readonly state$ = this._state.asObservable();

  private _walls$ = new BehaviorSubject<Wall2D[]>([]);
  readonly walls$ = this._walls$.asObservable();

  private _openings$ = new BehaviorSubject<Opening2D[]>([]);
  readonly openings$ = this._openings$.asObservable();

  private _rooms$ = new BehaviorSubject<Room2D[]>([]);
  readonly rooms$ = this._rooms$.asObservable();

  private _items$ = new BehaviorSubject<Item2D[]>([]);
  readonly items$ = this._items$.asObservable();

  private undoStack: PlanState[] = [];
  private redoStack: PlanState[] = [];
  private maxHistory = 200;

  constructor() {
    this._state.subscribe(s => {
      this._walls$.next(s.walls);
      this._openings$.next(s.openings);
      this._rooms$.next(s.rooms);
      this._items$.next(s.items);
    });
  }

  // -------- read --------
  getState() { return this._state.value; }
  getWalls() { return this._state.value.walls; }
  getOpenings() { return this._state.value.openings; }
  getRooms() { return this._state.value.rooms; }
  getItems() { return this._state.value.items; }
  getSettings() { return this._state.value.settings; }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }

  // -------- settings --------
  setGridSize(gridSize: number) {
    const cur = this._state.value;
    if (cur.settings.gridSize === gridSize) return;
    this.pushHistory();
    this._state.next({ ...cur, settings: { ...cur.settings, gridSize } });
  }

  // -------- walls --------
  addWall(w: Omit<Wall2D, 'id'>) {
    this.pushHistory();
    const wall: Wall2D = { id: uid('wall'), ...w };
    const cur = this._state.value;
    this._state.next({ ...cur, walls: [...cur.walls, wall] });
    return wall.id;
  }

  updateWall(id: string, patch: Partial<Omit<Wall2D, 'id'>>) {
    const cur = this._state.value;
    const idx = cur.walls.findIndex(w => w.id === id);
    if (idx < 0) return;

    this.pushHistory();
    const nextWalls = cur.walls.slice();
    nextWalls[idx] = { ...nextWalls[idx], ...patch, id };
    this._state.next({ ...cur, walls: nextWalls });
    this.clampOpeningsToWall(id);
  }

  deleteWall(id: string) {
    const cur = this._state.value;
    if (!cur.walls.some(w => w.id === id)) return;
    this.pushHistory();
    this._state.next({
      ...cur,
      walls: cur.walls.filter(w => w.id !== id),
      openings: cur.openings.filter(o => o.wallId !== id),
    });
  }

  // -------- openings --------
  addOpening(o: Omit<Opening2D, 'id'>) {
    this.pushHistory();
    const opening: Opening2D = { id: uid(o.kind), ...o };
    const cur = this._state.value;
    this._state.next({ ...cur, openings: [...cur.openings, opening] });
    return opening.id;
  }

  updateOpening(id: string, patch: Partial<Omit<Opening2D, 'id'>>) {
    const cur = this._state.value;
    const idx = cur.openings.findIndex(o => o.id === id);
    if (idx < 0) return;

    this.pushHistory();
    const next = cur.openings.slice();
    next[idx] = { ...next[idx], ...patch, id };
    this._state.next({ ...cur, openings: next });
  }

  deleteOpening(id: string) {
    const cur = this._state.value;
    if (!cur.openings.some(o => o.id === id)) return;
    this.pushHistory();
    this._state.next({ ...cur, openings: cur.openings.filter(o => o.id !== id) });
  }

  // -------- rooms --------
  addRoom(room: Omit<Room2D, 'id'>) {
    this.pushHistory();
    const r: Room2D = { id: uid('room'), ...room };
    const cur = this._state.value;
    this._state.next({ ...cur, rooms: [...cur.rooms, r] });
    return r.id;
  }

  updateRoom(id: string, patch: Partial<Omit<Room2D, 'id'>>) {
    const cur = this._state.value;
    const idx = cur.rooms.findIndex(r => r.id === id);
    if (idx < 0) return;

    this.pushHistory();
    const next = cur.rooms.slice();
    next[idx] = { ...next[idx], ...patch, id };
    this._state.next({ ...cur, rooms: next });
  }

  deleteRoom(id: string) {
    const cur = this._state.value;
    if (!cur.rooms.some(r => r.id === id)) return;
    this.pushHistory();
    this._state.next({ ...cur, rooms: cur.rooms.filter(r => r.id !== id) });
  }

  // -------- items --------
  addItem(item: Omit<Item2D, 'id'>) {
    this.pushHistory();
    const it: Item2D = { id: uid('item'), ...item };
    const cur = this._state.value;
    this._state.next({ ...cur, items: [...cur.items, it] });
    return it.id;
  }

  updateItem(id: string, patch: Partial<Omit<Item2D, 'id'>>) {
    const cur = this._state.value;
    const idx = cur.items.findIndex(i => i.id === id);
    if (idx < 0) return;

    this.pushHistory();
    const next = cur.items.slice();
    next[idx] = { ...next[idx], ...patch, id };
    this._state.next({ ...cur, items: next });
  }

  deleteItem(id: string) {
    const cur = this._state.value;
    if (!cur.items.some(i => i.id === id)) return;
    this.pushHistory();
    this._state.next({ ...cur, items: cur.items.filter(i => i.id !== id) });
  }

  // -------- clear --------
  clearAll() {
    const cur = this._state.value;
    if (!cur.walls.length && !cur.openings.length && !cur.rooms.length && !cur.items.length) return;
    this.pushHistory();
    this._state.next({ ...cur, walls: [], openings: [], rooms: [], items: [] });
  }
  clear() { this.clearAll(); }

  // -------- undo/redo --------
  undo() {
    if (!this.canUndo()) return;
    this.redoStack.push(cloneState(this._state.value));
    const prev = this.undoStack.pop()!;
    this._state.next(cloneState(prev));
  }

  redo() {
    if (!this.canRedo()) return;
    this.undoStack.push(cloneState(this._state.value));
    const next = this.redoStack.pop()!;
    this._state.next(cloneState(next));
  }

  // -------- save/load --------
  exportJSON() { return JSON.stringify(this._state.value, null, 2); }

  loadFromJSON(json: string) {
    const parsed = JSON.parse(json) as Partial<PlanState>;
    if (!parsed || !Array.isArray(parsed.walls)) throw new Error('Invalid project JSON');

    this.undoStack = [];
    this.redoStack = [];

    const cur = this._state.value;

    const next: PlanState = {
      version: Number(parsed.version ?? 3),
      settings: { ...cur.settings, ...(parsed.settings || {}) },
      walls: (parsed.walls || []).map((w: any) => ({
        id: w.id || uid('wall'),
        x1: +w.x1, y1: +w.y1,
        x2: +w.x2, y2: +w.y2,
        thickness: +((w.thickness ?? 12)),
        height: +((w.height ?? 120)),
        color: w.color || '#111111',
      })),
      openings: Array.isArray((parsed as any).openings) ? (parsed as any).openings.map((o: any) => ({
        id: o.id || uid(o.kind || 'open'),
        wallId: o.wallId,
        kind: o.kind === 'window' ? 'window' : 'door',
        offset: +o.offset || 0,
        width: +o.width || 80,
        bottom: +o.bottom || 0,
        height: +o.height || 80,
      })) : [],
      rooms: Array.isArray((parsed as any).rooms) ? (parsed as any).rooms.map((r: any) => ({
        id: r.id || uid('room'),
        name: r.name || 'Room',
        points: Array.isArray(r.points) ? r.points.map((n: any) => +n) : [],
        floorColor: r.floorColor || '#1f2937',
      })) : [],
      items: Array.isArray((parsed as any).items) ? (parsed as any).items.map((i: any) => ({
        id: i.id || uid('item'),
        kind: i.kind || 'table',
        x: +i.x || 0,
        y: +i.y || 0,
        w: +i.w || 80,
        h: +i.h || 50,
        rotation: +i.rotation || 0,
        color: i.color || '#94a3b8',
      })) : [],
    };

    this._state.next(next);
  }

  // -------- internal --------
  private pushHistory() {
    this.undoStack.push(cloneState(this._state.value));
    if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
    this.redoStack = [];
  }

  private clampOpeningsToWall(wallId: string) {
    const cur = this._state.value;
    const wall = cur.walls.find(w => w.id === wallId);
    if (!wall) return;

    const dx = wall.x2 - wall.x1;
    const dy = wall.y2 - wall.y1;
    const L = Math.max(1, Math.hypot(dx, dy));

    const nextOpenings = cur.openings.map(o => {
      if (o.wallId !== wallId) return o;
      const half = o.width / 2;
      const clamped = Math.max(half, Math.min(L - half, o.offset));
      return clamped === o.offset ? o : { ...o, offset: clamped };
    });

    this._state.next({ ...cur, openings: nextOpenings });
  }
}
