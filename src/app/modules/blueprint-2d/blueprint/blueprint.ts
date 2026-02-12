import { Component, ElementRef, Input, OnInit, ViewChild } from '@angular/core';
import Konva from 'konva';
import { PlanService, Wall2D } from '../../../core/services/plan';



type Mode = 'select' | 'wall' | 'pan';

@Component({
  selector: 'app-blueprint',
  standalone: true,
  template: `<div #container class="bp-container"></div>`,
  styles: [`
    .bp-container{
      width:100%;
      height:100%;
      background:#fafafa;
      touch-action: none;
      user-select: none;
      overflow: hidden;
    }
  `]
})
export class Blueprint implements OnInit {

  @Input() mode: Mode = 'wall';
  @ViewChild('container', { static: true }) containerRef!: ElementRef<HTMLDivElement>;

  stage!: Konva.Stage;
  gridLayer!: Konva.Layer;
  drawLayer!: Konva.Layer;

  private isDrawing = false;
  private currentLine?: Konva.Line;

  // two-finger gesture tracking
  private lastCenter: { x: number; y: number } | null = null;
  private lastDist = 0;

  private readonly gridSize = 40;

  constructor(private plan: PlanService) {}

  ngOnInit(): void {
    this.initCanvas();
  }

  private initCanvas() {
    const container = this.containerRef.nativeElement;

    this.stage = new Konva.Stage({
      container,
      width: container.clientWidth,
      height: container.clientHeight,
      draggable: false,
    });

    // separate layers: grid stays behind, drawings on top
    this.gridLayer = new Konva.Layer({ listening: false });
    this.drawLayer = new Konva.Layer();

    this.stage.add(this.gridLayer);
    this.stage.add(this.drawLayer);

    this.drawGrid();
    this.bindPointerEvents();
    this.bindTouchGestures();
    this.bindResize(container);
  }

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

  private bindPointerEvents() {
    // Start draw wall
    this.stage.on('pointerdown', (e) => {
      if (this.mode !== 'wall') return;

      // ignore if multitouch (handled by gesture)
      const evt: any = e.evt;
      if (evt?.touches?.length > 1) return;

      const p = this.stage.getPointerPosition();
      if (!p) return;

      const start = this.snapToGrid(p.x, p.y);

      this.isDrawing = true;

      this.currentLine = new Konva.Line({
        points: [start.x, start.y, start.x, start.y],
        stroke: '#111',
        strokeWidth: 5,
        lineCap: 'round',
        lineJoin: 'round'
      });

      this.drawLayer.add(this.currentLine);
      this.drawLayer.batchDraw();
    });

    // Update wall preview while drawing
    this.stage.on('pointermove', () => {
      if (!this.isDrawing || !this.currentLine) return;

      const p = this.stage.getPointerPosition();
      if (!p) return;

      const end = this.snapToGrid(p.x, p.y);
      const pts = this.currentLine.points();

      this.currentLine.points([pts[0], pts[1], end.x, end.y]);
      this.drawLayer.batchDraw();
    });

    // Finish wall & save to service
    this.stage.on('pointerup pointercancel', () => {
      if (this.isDrawing && this.currentLine) {
        const pts = this.currentLine.points();

        // Avoid saving tiny walls
        const dx = pts[2] - pts[0];
        const dy = pts[3] - pts[1];
        const len = Math.hypot(dx, dy);

        if (len >= this.gridSize) {
          this.plan.addWall({
            x1: pts[0], y1: pts[1],
            x2: pts[2], y2: pts[3],
            thickness: 12,  // in "2D units" (px for now)
            height: 120     // wall height (px for now)
          });
        } else {
          // too small -> remove it
          this.currentLine.destroy();
          this.drawLayer.batchDraw();
        }
      }

      this.isDrawing = false;
      this.currentLine = undefined;
    });
  }

  private bindTouchGestures() {
    const container = this.stage.container();

    // Two-finger: pinch zoom + pan (always enabled)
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

      // PAN
      const dx = center.x - this.lastCenter.x;
      const dy = center.y - this.lastCenter.y;
      this.stage.position({
        x: this.stage.x() + dx,
        y: this.stage.y() + dy
      });

      // ZOOM
      const scaleBy = dist / this.lastDist;
      const oldScale = this.stage.scaleX();
      const newScale = this.clamp(oldScale * scaleBy, 0.3, 3);

      // zoom around center point
      this.stage.scale({ x: newScale, y: newScale });

      this.lastCenter = center;
      this.lastDist = dist;

      this.stage.batchDraw();
    }, { passive: false });

    container.addEventListener('touchend', () => {
      this.lastCenter = null;
      this.lastDist = 0;
    });

    // Mouse wheel zoom (nice on trackpad/mouse)
    container.addEventListener('wheel', (e: WheelEvent) => {
      e.preventDefault();

      const scaleBy = 1.05;
      const oldScale = this.stage.scaleX();

      const pointer = this.stage.getPointerPosition();
      if (!pointer) return;

      const direction = e.deltaY > 0 ? -1 : 1;
      const newScale = direction > 0 ? oldScale * scaleBy : oldScale / scaleBy;

      this.stage.scale({ x: this.clamp(newScale, 0.3, 3), y: this.clamp(newScale, 0.3, 3) });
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

  private snapToGrid(x: number, y: number) {
    return {
      x: Math.round(x / this.gridSize) * this.gridSize,
      y: Math.round(y / this.gridSize) * this.gridSize
    };
  }

  private clamp(v: number, min: number, max: number) {
    return Math.max(min, Math.min(max, v));
  }
}
