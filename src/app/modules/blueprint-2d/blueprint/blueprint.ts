import { Component, ElementRef, Input, OnDestroy, OnInit, ViewChild } from '@angular/core';
import Konva from 'konva';
import { Subscription, combineLatest } from 'rxjs';
import {
  PlanService,
  Wall2D,
  Opening2D,
  OpeningKind,
  Room2D,
  Item2D,
  ItemKind
} from '../../../core/services/plan';

type Mode = 'select' | 'wall' | 'pan' | 'door' | 'window' | 'room' | 'item' | 'pillar' | 'stairs' | 'roof';

@Component({
  selector: 'app-blueprint',
  standalone: true,
  templateUrl: './blueprint.html',
  styleUrl: './blueprint.css'
})
export class Blueprint implements OnInit, OnDestroy {

  @Input() mode: Mode = 'wall';
  @Input() snapGrid = true;
  @Input() angleSnap = true;

  // furniture kind comes from App (we’ll add it in M3 App UI)
  @Input() itemKind: ItemKind = 'table';

  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;

  stage!: Konva.Stage;
  gridLayer!: Konva.Layer;
  roomLayer!: Konva.Layer;
  wallLayer!: Konva.Layer;
  openingLayer!: Konva.Layer;
  itemLayer!: Konva.Layer;
  uiLayer!: Konva.Layer;
  columnLayer!: Konva.Layer;
  stairLayer!: Konva.Layer;
  roofLayer!: Konva.Layer;


  private sub?: Subscription;
  private settingsSub?: Subscription;

  private gridSize = 40;

  // draw wall
  private isDrawingWall = false;
  private currentWallPreview?: Konva.Line;

  // draw room polygon
  private isDrawingRoom = false;
  private roomPoints: number[] = [];
  private roomPreviewLine?: Konva.Line;
  private roomPreviewFill?: Konva.Line; // closed polygon (stroke+fill)

  // selection
  private selectedType: 'wall' | 'opening' | 'room' | 'item' | null = null;
  private selectedId?: string;

  private selectedWallLine?: Konva.Line;
  private handleA?: Konva.Circle;
  private handleB?: Konva.Circle;

  private selectedOpeningNode?: Konva.Group;
  private selectedRoomNode?: Konva.Line;
  private selectedItemNode?: Konva.Group;

  // pan helpers
  private spacePanning = false;
  private lastCenter: { x: number; y: number } | null = null;
  private lastDist = 0;

  constructor(private plan: PlanService) { }

  ngOnInit(): void {
    this.initCanvas();
    this.roofLayer = new Konva.Layer();
    this.columnLayer = new Konva.Layer();
    this.stairLayer = new Konva.Layer();

    this.stage.add(this.roofLayer);
    this.stage.add(this.columnLayer);
    this.stage.add(this.stairLayer);


    this.sub = combineLatest([
      this.plan.walls$,
      this.plan.openings$,
      this.plan.rooms$,
      this.plan.items$

    ]).subscribe(([walls, openings, rooms, items]) => {
      this.rebuildRooms(rooms);
      this.rebuildWalls(walls);
      this.rebuildOpenings(walls, openings);
      this.rebuildItems(items);
    });
    

    this.settingsSub = this.plan.state$.subscribe(s => {
      this.gridSize = s.settings.gridSize || 40;
      this.drawGrid();
      this.stage.batchDraw();
    });
    
    

    this.bindKeyboard();
    this.bindPointerEvents();
    this.bindTouchGestures();
    this.bindPanDrag();
    this.bindResize(this.containerRef.nativeElement);

  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.settingsSub?.unsubscribe();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.stage?.destroy();
  }

  // called from App
  deleteSelected() {
    if (!this.selectedId || !this.selectedType) return;

    if (this.selectedType === 'wall') this.plan.deleteWall(this.selectedId);
    else if (this.selectedType === 'opening') this.plan.deleteOpening(this.selectedId);
    else if (this.selectedType === 'room') this.plan.deleteRoom(this.selectedId);
    else if (this.selectedType === 'item') this.plan.deleteItem(this.selectedId);

    this.clearSelection();
  }

  // ---------------- INIT ----------------
  private initCanvas() {
    const container = this.containerRef.nativeElement;

    this.stage = new Konva.Stage({
      container,
      width: container.clientWidth,
      height: container.clientHeight,
      draggable: false,
    });

    this.gridLayer = new Konva.Layer({ listening: false });
    this.roomLayer = new Konva.Layer();
    this.wallLayer = new Konva.Layer();
    this.openingLayer = new Konva.Layer();
    this.itemLayer = new Konva.Layer();
    this.uiLayer = new Konva.Layer();

    this.stage.add(this.gridLayer);
    this.stage.add(this.roomLayer);
    this.stage.add(this.wallLayer);
    this.stage.add(this.openingLayer);
    this.stage.add(this.itemLayer);
    this.stage.add(this.uiLayer);

    this.drawGrid();
  }

  // ---------------- GRID ----------------
  private drawGrid() {
    this.gridLayer.destroyChildren();
    const w = this.stage.width();
    const h = this.stage.height();

    for (let i = 0; i <= w / this.gridSize; i++) {
      this.gridLayer.add(new Konva.Line({
        points: [i * this.gridSize, 0, i * this.gridSize, h],
        stroke: '#e6e6e6',
        strokeWidth: 1
      }));
    }
    for (let j = 0; j <= h / this.gridSize; j++) {
      this.gridLayer.add(new Konva.Line({
        points: [0, j * this.gridSize, w, j * this.gridSize],
        stroke: '#e6e6e6',
        strokeWidth: 1
      }));
    }
    this.gridLayer.draw();
  }

  // ---------------- ROOMS ----------------
  private rebuildRooms(rooms: Room2D[]) {
    const keepId = this.selectedType === 'room' ? this.selectedId : undefined;

    this.roomLayer.destroyChildren();

    for (const r of rooms) {
      if (!r.points || r.points.length < 6) continue;

      const poly = new Konva.Line({
        points: r.points,
        closed: true,
        fill: r.floorColor || 'rgba(100,116,139,0.15)',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        name: 'room'
      });
      poly.setAttr('roomId', r.id);

      // label at centroid-ish
      const c = this.polygonCentroid(r.points);
      const label = new Konva.Text({
        x: c.x - 60,
        y: c.y - 10,
        width: 120,
        text: r.name || 'Room',
        fontSize: 14,
        fontStyle: 'bold',
        align: 'center',
        fill: '#0f172a',
        opacity: 0.85,
        name: 'roomLabel',
        listening: false
      });

      poly.on('click tap', () => {
        if (this.mode !== 'select') return;
        this.selectRoom(poly);
      });

      this.roomLayer.add(poly);
      this.roomLayer.add(label);

      if (keepId && r.id === keepId) {
        this.selectedType = 'room';
        this.selectedId = keepId;
        this.selectedRoomNode = poly;
        this.applyRoomSelectedStyle(poly, true);
      }
    }

    this.roomLayer.batchDraw();
  }

  private selectRoom(poly: Konva.Line) {
    this.clearSelection();
    this.selectedType = 'room';
    this.selectedId = poly.getAttr('roomId');
    this.selectedRoomNode = poly;
    this.applyRoomSelectedStyle(poly, true);
    this.roomLayer.batchDraw();
  }

  private applyRoomSelectedStyle(poly: Konva.Line, selected: boolean) {
    if (selected) {
      poly.stroke('#0ea5e9');
      poly.strokeWidth(3);
    } else {
      poly.stroke('#334155');
      poly.strokeWidth(2);
    }
  }

  // ---------------- ITEMS ----------------
  private rebuildItems(items: Item2D[]) {
    const keepId = this.selectedType === 'item' ? this.selectedId : undefined;

    this.itemLayer.destroyChildren();

    for (const it of items) {
      const g = this.makeItemNode(it);
      this.itemLayer.add(g);

      if (keepId && it.id === keepId) {
        this.selectedType = 'item';
        this.selectedId = keepId;
        this.selectedItemNode = g;
        this.applyItemSelectedStyle(g, true);
      }
    }

    this.itemLayer.batchDraw();
  }

  private makeItemNode(it: Item2D) {
    const g = new Konva.Group({
      x: it.x,
      y: it.y,
      rotation: it.rotation || 0,
      draggable: true,
      name: 'item'
    });
    g.setAttr('itemId', it.id);

    const r = new Konva.Rect({
      x: -it.w / 2,
      y: -it.h / 2,
      width: it.w,
      height: it.h,
      fill: it.color || '#94a3b8',
      stroke: '#0f172a',
      strokeWidth: 2,
      cornerRadius: 10,
      opacity: 0.95
    });

    const label = new Konva.Text({
      x: -it.w / 2,
      y: -8,
      width: it.w,
      text: it.kind.toUpperCase(),
      fontSize: 11,
      align: 'center',
      fill: '#0f172a',
      opacity: 0.8,
      listening: false
    });

    // icon-ish line
    const mark = new Konva.Line({
      points: [-it.w / 2 + 10, -it.h / 2 + 10, it.w / 2 - 10, -it.h / 2 + 10],
      stroke: '#0f172a',
      strokeWidth: 2,
      opacity: 0.25,
      listening: false
    });

    g.add(r, mark, label);

    g.on('click tap', () => {
      if (this.mode !== 'select') return;
      this.selectItem(g);
    });

    g.on('dragstart', () => { if (this.mode !== 'select') g.stopDrag(); });

    g.on('dragmove', () => {
      if (this.mode !== 'select') return;
      const p = this.snapPoint({ x: g.x(), y: g.y() });
      g.position(p);
      this.itemLayer.batchDraw();
    });

    g.on('dragend', () => {
      if (this.mode !== 'select') return;
      const p = this.snapPoint({ x: g.x(), y: g.y() });
      this.plan.updateItem(it.id, { x: p.x, y: p.y, rotation: g.rotation() });
    });

    return g;
  }

  private selectItem(g: Konva.Group) {
    this.clearSelection();
    this.selectedType = 'item';
    this.selectedId = g.getAttr('itemId');
    this.selectedItemNode = g;
    this.applyItemSelectedStyle(g, true);
    this.itemLayer.batchDraw();
  }

  private applyItemSelectedStyle(g: Konva.Group, selected: boolean) {
    g.opacity(selected ? 1 : 0.92);
    g.scale({ x: selected ? 1.05 : 1, y: selected ? 1.05 : 1 });
  }

  // ---------------- WALLS ----------------
  private rebuildWalls(walls: Wall2D[]) {
    const keepId = this.selectedType === 'wall' ? this.selectedId : undefined;

    this.wallLayer.destroyChildren();

    for (const w of walls) {
      const line = new Konva.Line({
        points: [w.x1, w.y1, w.x2, w.y2],
        stroke: w.color || '#111',
        strokeWidth: 5,
        lineCap: 'round',
        lineJoin: 'round',
        name: 'wall'
      });

      line.setAttr('wallId', w.id);

      // Drag whole wall in select mode
      line.draggable(true);
      line.on('dragstart', () => { if (this.mode !== 'select') line.stopDrag(); });
      line.on('dragmove', () => {
        if (this.mode !== 'select') return;
        this.updateHandlesFromLine(line);
        this.uiLayer.batchDraw();
      });
      line.on('dragend', () => {
        if (this.mode !== 'select') return;
        const pts = line.points();
        const a = this.snapPoint({ x: pts[0], y: pts[1] });
        const b = this.snapPoint({ x: pts[2], y: pts[3] });
        this.plan.updateWall(w.id, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      });

      // select wall
      line.on('click tap', () => {
        if (this.mode !== 'select') return;
        this.selectWall(line);
      });

      this.wallLayer.add(line);

      if (keepId && w.id === keepId) {
        this.selectedType = 'wall';
        this.selectedId = keepId;
        this.selectedWallLine = line;
      }
    }

    if (this.selectedType === 'wall' && this.selectedWallLine) {
      this.applyWallSelectedStyle(this.selectedWallLine, true);
      this.showWallHandles();
    } else {
      this.clearWallHandles();
    }

    this.wallLayer.batchDraw();
  }

  // ---------------- OPENINGS ----------------
  private rebuildOpenings(walls: Wall2D[], openings: Opening2D[]) {
    const keepId = this.selectedType === 'opening' ? this.selectedId : undefined;

    this.openingLayer.destroyChildren();
    const wallMap = new Map(walls.map(w => [w.id, w]));

    for (const o of openings) {
      const wall = wallMap.get(o.wallId);
      if (!wall) continue;

      const node = this.makeOpeningNode(wall, o);
      this.openingLayer.add(node);

      if (keepId && o.id === keepId) {
        this.selectedType = 'opening';
        this.selectedId = keepId;
        this.selectedOpeningNode = node;
        this.applyOpeningSelectedStyle(node, true);
      }
    }

    this.openingLayer.batchDraw();
  }

  private makeOpeningNode(w: Wall2D, o: Opening2D) {
    const { ux, uy, L, angle } = this.wallUnit(w);

    const off = Math.max(0, Math.min(L, o.offset));
    const cx = w.x1 + ux * off;
    const cy = w.y1 + uy * off;

    const g = new Konva.Group({
      x: cx,
      y: cy,
      rotation: angle * 180 / Math.PI,
      name: 'opening',
      draggable: true
    });

    g.setAttr('openingId', o.id);
    g.setAttr('wallId', o.wallId);

    if (o.kind === 'door') {
      g.add(new Konva.Rect({
        x: -o.width / 2, y: -6,
        width: o.width, height: 12,
        fill: '#b45309', opacity: 0.95, cornerRadius: 3
      }));
      g.add(new Konva.Arc({
        x: -o.width / 2, y: 0,
        innerRadius: o.width * 0.8,
        outerRadius: o.width * 0.8,
        angle: 90,
        stroke: '#b45309', strokeWidth: 2, opacity: 0.7
      }));
    } else {
      g.add(new Konva.Rect({
        x: -o.width / 2, y: -5,
        width: o.width, height: 10,
        fill: '#0284c7', opacity: 0.85, cornerRadius: 3
      }));
      g.add(new Konva.Line({
        points: [-o.width / 2, 0, o.width / 2, 0],
        stroke: '#e0f2fe', strokeWidth: 2, opacity: 0.9
      }));
    }

    // select opening
    g.on('click tap', () => {
      if (this.mode !== 'select') return;
      this.selectOpening(g);
    });

    // drag opening along wall
    g.on('dragstart', () => { if (this.mode !== 'select') g.stopDrag(); });
    g.on('dragmove', () => {
      if (this.mode !== 'select') return;

      const p = { x: g.x(), y: g.y() };
      const off2 = this.projectOffsetOnWall(w, p.x, p.y);

      const half = o.width / 2;
      const clamped = Math.max(half, Math.min(L - half, off2));

      g.position({ x: w.x1 + ux * clamped, y: w.y1 + uy * clamped });
      this.openingLayer.batchDraw();
    });
    g.on('dragend', () => {
      if (this.mode !== 'select') return;

      const p = { x: g.x(), y: g.y() };
      const off2 = this.projectOffsetOnWall(w, p.x, p.y);

      const half = o.width / 2;
      const clamped = Math.max(half, Math.min(L - half, off2));

      this.plan.updateOpening(o.id, { offset: clamped });
    });

    return g;
  }

  private selectWall(line: Konva.Line) {
    this.clearSelection();
    this.selectedType = 'wall';
    this.selectedId = line.getAttr('wallId');
    this.selectedWallLine = line;

    this.applyWallSelectedStyle(line, true);
    this.showWallHandles();
    this.wallLayer.batchDraw();
  }

  private selectOpening(g: Konva.Group) {
    this.clearSelection();
    this.selectedType = 'opening';
    this.selectedId = g.getAttr('openingId');
    this.selectedOpeningNode = g;

    this.applyOpeningSelectedStyle(g, true);
    this.openingLayer.batchDraw();
  }

  private applyWallSelectedStyle(line: Konva.Line, selected: boolean) {
    if (selected) {
      line.stroke('#0ea5e9');
      line.strokeWidth(6);
    } else {
      line.stroke('#111');
      line.strokeWidth(5);
    }
  }

  private applyOpeningSelectedStyle(g: Konva.Group, selected: boolean) {
    g.opacity(selected ? 1 : 0.9);
    g.scale({ x: selected ? 1.05 : 1, y: selected ? 1.05 : 1 });
  }

  // ---------------- POINTER EVENTS ----------------
  private bindPointerEvents() {
    this.stage.on('pointerdown', (e) => {
      const evt: any = e.evt;
      if (evt?.touches?.length > 1) return;
      if (this.spacePanning) return;

      // SELECT MODE
      if (this.mode === 'select') {
        const t = e.target;

        // opening click (shape inside group)
        const parent = t?.getParent?.();
        if (parent?.name?.() === 'opening') {
          this.selectOpening(parent as Konva.Group);
          return;
        }

        // item click (shape inside group)
        if (parent?.name?.() === 'item') {
          this.selectItem(parent as Konva.Group);
          return;
        }

        if (t && t.name() === 'room') { this.selectRoom(t as Konva.Line); return; }
        if (t && t.name() === 'wall') { this.selectWall(t as Konva.Line); return; }

        this.clearSelection();
        return;
      }

      // ROOM TOOL (polygon)
      if (this.mode === 'room') {
        const p = this.stage.getPointerPosition();
        if (!p) return;

        const world = this.toWorld(p.x, p.y);
        const pt = this.snapPoint(world);

        // start room
        if (!this.isDrawingRoom) {
          this.clearSelection();
          this.isDrawingRoom = true;
          this.roomPoints = [pt.x, pt.y];

          this.roomPreviewLine = new Konva.Line({
            points: [pt.x, pt.y, pt.x, pt.y],
            stroke: '#0ea5e9',
            strokeWidth: 2,
            lineCap: 'round',
            lineJoin: 'round',
            dash: [6, 6],
            listening: false
          });

          this.roomPreviewFill = new Konva.Line({
            points: [pt.x, pt.y],
            closed: true,
            fill: 'rgba(14,165,233,0.12)',
            stroke: '#0ea5e9',
            strokeWidth: 2,
            listening: false
          });

          this.uiLayer.add(this.roomPreviewFill);
          this.uiLayer.add(this.roomPreviewLine);
          this.uiLayer.batchDraw();
          return;
        }

        // add point
        this.roomPoints.push(pt.x, pt.y);
        this.updateRoomPreview({ x: pt.x, y: pt.y });
        return;
      }

      // ITEM TOOL (place)
      if (this.mode === 'item') {
        const p = this.stage.getPointerPosition();
        if (!p) return;

        const world = this.toWorld(p.x, p.y);
        const pt = this.snapPoint(world);

        const def = this.defaultItem(this.itemKind);
        this.plan.addItem({
          kind: this.itemKind,
          x: pt.x,
          y: pt.y,
          w: def.w,
          h: def.h,
          rotation: 0,
          color: def.color
        });

        return;
      }

      // DOOR / WINDOW placement (click wall)
      if (this.mode === 'door' || this.mode === 'window') {
        const t = e.target;
        if (!t || t.name() !== 'wall') return;

        const wallId = (t as Konva.Line).getAttr('wallId') as string;
        const wall = this.plan.getWalls().find(w => w.id === wallId);
        if (!wall) return;

        const p = this.stage.getPointerPosition();
        if (!p) return;

        const world = this.toWorld(p.x, p.y);
        const { L } = this.wallUnit(wall);
        const rawOffset = this.projectOffsetOnWall(wall, world.x, world.y);

        const kind: OpeningKind = this.mode === 'door' ? 'door' : 'window';
        const defaults = kind === 'door'
          ? { width: 80, bottom: 0, height: 90 }
          : { width: 70, bottom: 35, height: 50 };

        const half = defaults.width / 2;
        const clamped = Math.max(half, Math.min(L - half, rawOffset));

        this.plan.addOpening({
          wallId,
          kind,
          offset: clamped,
          width: defaults.width,
          bottom: defaults.bottom,
          height: defaults.height
        });
        return;
      }

      // WALL TOOL
      if (this.mode !== 'wall') return;

      const p = this.stage.getPointerPosition();
      if (!p) return;

      this.clearSelection();

      const world = this.toWorld(p.x, p.y);
      const start = this.snapPoint(world);

      this.isDrawingWall = true;
      this.currentWallPreview = new Konva.Line({
        points: [start.x, start.y, start.x, start.y],
        stroke: '#111',
        strokeWidth: 5,
        lineCap: 'round',
        lineJoin: 'round'
      });

      this.wallLayer.add(this.currentWallPreview);
      this.wallLayer.batchDraw();
    });

    this.stage.on('pointermove', (e) => {
      // room preview update
      if (this.isDrawingRoom && this.roomPoints.length >= 2) {
        const p = this.stage.getPointerPosition();
        if (!p) return;
        const world = this.toWorld(p.x, p.y);
        let pt = this.snapPoint(world);

        const evt: any = e.evt;
        const shift = !!evt?.shiftKey;
        if (shift && this.roomPoints.length >= 2) {
          // axis snap relative to last point
          const lx = this.roomPoints[this.roomPoints.length - 2];
          const ly = this.roomPoints[this.roomPoints.length - 1];
          const dx = Math.abs(pt.x - lx);
          const dy = Math.abs(pt.y - ly);
          pt = (dx > dy) ? { x: pt.x, y: ly } : { x: lx, y: pt.y };
        }

        this.updateRoomPreview(pt);
        return;
      }

      // wall preview update
      if (!this.isDrawingWall || !this.currentWallPreview) return;

      const p = this.stage.getPointerPosition();
      if (!p) return;

      const world = this.toWorld(p.x, p.y);
      const pts = this.currentWallPreview.points();
      const start = { x: pts[0], y: pts[1] };

      let end = this.snapPoint(world);

      const evt: any = e.evt;
      const shift = !!evt?.shiftKey;
      if (shift) {
        const dx = Math.abs(end.x - start.x);
        const dy = Math.abs(end.y - start.y);
        end = (dx > dy) ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
      }

      if (this.angleSnap && !shift) {
        end = this.snapAngle(start, end);
        if (this.snapGrid) end = this.snapPoint(end);
      }

      this.currentWallPreview.points([start.x, start.y, end.x, end.y]);
      this.wallLayer.batchDraw();
    });

    this.stage.on('dblclick dbltap', () => {
      // finish room
      if (this.mode === 'room' && this.isDrawingRoom) {
        this.finishRoom();
      }
    });

    this.stage.on('pointerup pointercancel', () => {
      if (this.isDrawingWall && this.currentWallPreview) {
        const pts = this.currentWallPreview.points();
        const len = Math.hypot(pts[2] - pts[0], pts[3] - pts[1]);

        this.currentWallPreview.destroy();
        this.wallLayer.batchDraw();

        if (len >= this.gridSize) {
          this.plan.addWall({
            x1: pts[0], y1: pts[1],
            x2: pts[2], y2: pts[3],
            thickness: 12,
            height: 120,
            color: '#111111'
          });
        }
      }

      this.isDrawingWall = false;
      this.currentWallPreview = undefined;
    });
  }

  private updateRoomPreview(cursor: { x: number; y: number }) {
    if (!this.roomPreviewLine || !this.roomPreviewFill) return;

    const pts = [...this.roomPoints, cursor.x, cursor.y];
    this.roomPreviewLine.points(pts);

    // closed preview uses only placed points (not cursor)
    if (this.roomPoints.length >= 6) {
      this.roomPreviewFill.points(this.roomPoints);
    } else {
      this.roomPreviewFill.points(this.roomPoints);
    }

    this.uiLayer.batchDraw();
  }

  private finishRoom() {
    // need at least 3 points (6 nums)
    if (this.roomPoints.length < 6) {
      this.cancelRoom();
      return;
    }

    // auto close by keeping as is; Konva will close in render
    const pts = this.roomPoints.slice();

    // cleanup preview
    this.roomPreviewLine?.destroy();
    this.roomPreviewFill?.destroy();
    this.roomPreviewLine = undefined;
    this.roomPreviewFill = undefined;
    this.uiLayer.batchDraw();

    this.isDrawingRoom = false;
    this.roomPoints = [];

    this.plan.addRoom({
      name: 'Room',
      points: pts,
      floorColor: 'rgba(100,116,139,0.18)'
    });
  }

  private cancelRoom() {
    this.roomPreviewLine?.destroy();
    this.roomPreviewFill?.destroy();
    this.roomPreviewLine = undefined;
    this.roomPreviewFill = undefined;
    this.uiLayer.batchDraw();

    this.isDrawingRoom = false;
    this.roomPoints = [];
  }

  // ---------------- SELECTION CLEAR ----------------
  private clearSelection() {
    if (this.selectedType === 'wall' && this.selectedWallLine) {
      this.applyWallSelectedStyle(this.selectedWallLine, false);
    }
    if (this.selectedType === 'opening' && this.selectedOpeningNode) {
      this.applyOpeningSelectedStyle(this.selectedOpeningNode, false);
    }
    if (this.selectedType === 'room' && this.selectedRoomNode) {
      this.applyRoomSelectedStyle(this.selectedRoomNode, false);
    }
    if (this.selectedType === 'item' && this.selectedItemNode) {
      this.applyItemSelectedStyle(this.selectedItemNode, false);
    }

    this.selectedType = null;
    this.selectedId = undefined;
    this.selectedWallLine = undefined;
    this.selectedOpeningNode = undefined;
    this.selectedRoomNode = undefined;
    this.selectedItemNode = undefined;

    this.clearWallHandles();

    this.wallLayer.batchDraw();
    this.openingLayer.batchDraw();
    this.roomLayer.batchDraw();
    this.itemLayer.batchDraw();
    this.uiLayer.batchDraw();
  }

  // ---------------- WALL HANDLES ----------------
  private showWallHandles() {
    this.clearWallHandles();
    if (!this.selectedWallLine || !this.selectedId) return;

    const pts = this.selectedWallLine.points();
    const a = { x: pts[0], y: pts[1] };
    const b = { x: pts[2], y: pts[3] };

    const makeHandle = (x: number, y: number) => {
      const c = new Konva.Circle({
        x, y, radius: 10,
        fill: '#fff',
        stroke: '#0ea5e9',
        strokeWidth: 3,
        draggable: true
      });

      c.on('dragstart', () => { if (this.mode !== 'select') c.stopDrag(); });

      c.on('dragmove', () => {
        if (!this.selectedWallLine || !this.handleA || !this.handleB) return;

        const p = this.snapPoint({ x: c.x(), y: c.y() });
        c.position(p);

        this.selectedWallLine.points([this.handleA.x(), this.handleA.y(), this.handleB.x(), this.handleB.y()]);
        this.wallLayer.batchDraw();
        this.uiLayer.batchDraw();
      });

      c.on('dragend', () => {
        if (!this.selectedWallLine || !this.selectedId) return;
        const pts2 = this.selectedWallLine.points();
        this.plan.updateWall(this.selectedId, { x1: pts2[0], y1: pts2[1], x2: pts2[2], y2: pts2[3] });
      });

      return c;
    };

    this.handleA = makeHandle(a.x, a.y);
    this.handleB = makeHandle(b.x, b.y);

    this.uiLayer.add(this.handleA, this.handleB);
    this.uiLayer.batchDraw();
  }

  private clearWallHandles() {
    this.handleA?.destroy();
    this.handleB?.destroy();
    this.handleA = undefined;
    this.handleB = undefined;
    this.uiLayer.batchDraw();
  }

  private updateHandlesFromLine(line: Konva.Line) {
    if (!this.handleA || !this.handleB) return;
    const pts = line.points();
    this.handleA.position({ x: pts[0], y: pts[1] });
    this.handleB.position({ x: pts[2], y: pts[3] });
  }

  // ---------------- PAN / ZOOM ----------------
  private bindPanDrag() {
    this.stage.on('mousedown touchstart', (e) => {
      const evt: any = e.evt;
      if (evt?.touches?.length > 1) return;

      const shouldPan = (this.mode === 'pan') || this.spacePanning;
      if (!shouldPan) return;

      this.stage.draggable(true);
      this.stage.startDrag();
    });

    this.stage.on('mouseup touchend', () => {
      this.stage.draggable(false);
    });
  }

  private bindTouchGestures() {
    const container = this.stage.container();

    container.addEventListener('touchmove', (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();

      const t1 = e.touches[0];
      const t2 = e.touches[1];

      const p1 = { x: t1.clientX, y: t1.clientY };
      const p2 = { x: t2.clientX, y: t2.clientY };

      const center = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);

      if (!this.lastCenter) {
        this.lastCenter = center;
        this.lastDist = dist;
        return;
      }

      const dx = center.x - this.lastCenter.x;
      const dy = center.y - this.lastCenter.y;
      this.stage.position({ x: this.stage.x() + dx, y: this.stage.y() + dy });

      const scaleBy = dist / this.lastDist;
      const oldScale = this.stage.scaleX();
      const newScale = this.clamp(oldScale * scaleBy, 0.3, 3);

      this.stage.scale({ x: newScale, y: newScale });
      this.lastCenter = center;
      this.lastDist = dist;
      this.stage.batchDraw();
    }, { passive: false });

    container.addEventListener('touchend', () => {
      this.lastCenter = null;
      this.lastDist = 0;
    });

    container.addEventListener('wheel', (e: WheelEvent) => {
      e.preventDefault();
      const scaleBy = 1.05;
      const oldScale = this.stage.scaleX();
      const direction = e.deltaY > 0 ? -1 : 1;
      const newScale = direction > 0 ? oldScale * scaleBy : oldScale / scaleBy;
      const clamped = this.clamp(newScale, 0.3, 3);
      this.stage.scale({ x: clamped, y: clamped });
      this.stage.batchDraw();
    }, { passive: false });
  }

  private bindResize(container: HTMLDivElement) {
    const ro = new ResizeObserver(() => {
      this.stage.width(container.clientWidth);
      this.stage.height(container.clientHeight);
      this.drawGrid();
      this.stage.batchDraw();
    });
    ro.observe(container);
  }

  // ---------------- KEYBOARD ----------------
  private bindKeyboard() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;

    const ctrl = e.ctrlKey || e.metaKey;

    if (e.code === 'Space') { this.spacePanning = true; return; }

    if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); this.plan.undo(); return; }
    if ((ctrl && e.key.toLowerCase() === 'y') || (ctrl && e.shiftKey && e.key.toLowerCase() === 'z')) {
      e.preventDefault(); this.plan.redo(); return;
    }

    // rotate selected item
    if (e.key.toLowerCase() === 'r') {
      if (this.selectedType === 'item' && this.selectedId) {
        const item = this.plan.getItems().find(i => i.id === this.selectedId);
        if (!item) return;
        const rot = ((item.rotation || 0) + 15) % 360;
        this.plan.updateItem(this.selectedId, { rotation: rot });
      }
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.deleteSelected();
      return;
    }

    if (e.key === 'Escape') {
      // cancel room drawing or clear selection
      if (this.isDrawingRoom) this.cancelRoom();
      else this.clearSelection();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') this.spacePanning = false;
  };

  // ---------------- HELPERS ----------------
  private toWorld(stageX: number, stageY: number) {
    const scale = this.stage.scaleX();
    return { x: (stageX - this.stage.x()) / scale, y: (stageY - this.stage.y()) / scale };
  }

  private snapPoint(p: { x: number; y: number }) {
    if (!this.snapGrid) return p;
    return {
      x: Math.round(p.x / this.gridSize) * this.gridSize,
      y: Math.round(p.y / this.gridSize) * this.gridSize
    };
  }

  private snapAngle(a: { x: number; y: number }, b: { x: number; y: number }) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const r = Math.hypot(dx, dy);
    if (r < 0.001) return b;

    const ang = Math.atan2(dy, dx);
    const step = Math.PI / 4; // 45°
    const snapped = Math.round(ang / step) * step;

    return { x: a.x + Math.cos(snapped) * r, y: a.y + Math.sin(snapped) * r };
  }

  private clamp(v: number, min: number, max: number) {
    return Math.max(min, Math.min(max, v));
  }

  private wallUnit(w: Wall2D) {
    const dx = w.x2 - w.x1;
    const dy = w.y2 - w.y1;
    const L = Math.max(1, Math.hypot(dx, dy));
    return { dx, dy, L, ux: dx / L, uy: dy / L, angle: Math.atan2(dy, dx) };
  }

  private projectOffsetOnWall(w: Wall2D, px: number, py: number) {
    const { ux, uy, L } = this.wallUnit(w);
    const vx = px - w.x1;
    const vy = py - w.y1;
    const t = vx * ux + vy * uy;
    return Math.max(0, Math.min(L, t));
  }

  private polygonCentroid(points: number[]) {
    // simple centroid for non-self-intersecting polygon
    let x = 0, y = 0;
    const n = points.length / 2;
    for (let i = 0; i < n; i++) {
      x += points[i * 2];
      y += points[i * 2 + 1];
    }
    return { x: x / n, y: y / n };
  }

  private defaultItem(kind: ItemKind) {
    switch (kind) {
      case 'bed': return { w: 120, h: 80, color: '#fca5a5' };
      case 'sofa': return { w: 120, h: 60, color: '#a7f3d0' };
      case 'table': return { w: 80, h: 60, color: '#fde68a' };
      case 'fan': return { w: 50, h: 50, color: '#93c5fd' };
      case 'cooler': return { w: 60, h: 50, color: '#c4b5fd' };
      case 'fridge': return { w: 60, h: 70, color: '#e2e8f0' };
      default: return { w: 80, h: 60, color: '#94a3b8' };
    }
  }
}
