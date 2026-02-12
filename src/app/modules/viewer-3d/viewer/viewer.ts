import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import * as THREE from 'three';
import earcut from 'earcut';
import { OrbitControls } from 'three-stdlib';
import { Subscription, combineLatest } from 'rxjs';
import { PlanService, Wall2D, Opening2D, Room2D, Item2D } from '../../../core/services/plan';

@Component({
  selector: 'app-viewer',
  standalone: true,
  templateUrl: './viewer.html',
  styleUrl: './viewer.css',
})
export class ViewerComponent implements OnInit, OnDestroy {

  @ViewChild('canvasContainer', { static: true }) canvasRef!: ElementRef<HTMLDivElement>;

  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private renderer!: THREE.WebGLRenderer;
  private controls!: OrbitControls;

  private wallsGroup = new THREE.Group();
  private floorsGroup = new THREE.Group();
  private itemsGroup = new THREE.Group();

  private sub?: Subscription;

  private gridHelper?: THREE.GridHelper;
  private axesHelper?: THREE.AxesHelper;

  gridVisible = true;
  axesVisible = false;

  private ro?: ResizeObserver;
  private rafId?: number;

  constructor(private plan: PlanService) {}

  ngOnInit(): void {
    this.initThree();

    this.sub = combineLatest([
      this.plan.walls$,
      this.plan.openings$,
      this.plan.rooms$,
      this.plan.items$
    ]).subscribe(([walls, openings, rooms, items]) => {
      this.rebuildFloors(rooms);
      this.rebuildWalls(walls, openings);
      this.rebuildItems(items);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();

    this.ro?.disconnect();
    if (this.rafId) cancelAnimationFrame(this.rafId);

    this.disposeGroup(this.wallsGroup);
    this.disposeGroup(this.floorsGroup);
    this.disposeGroup(this.itemsGroup);

    this.controls?.dispose();
    this.renderer?.dispose();

    const canvas = this.renderer?.domElement;
    if (canvas?.parentElement) canvas.parentElement.removeChild(canvas);
  }

  // ---------------- UI ACTIONS ----------------
  resetView() {
    if (!this.controls || !this.camera) return;
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(400, 300, 400);
    this.controls.update();
  }

  toggleGrid() {
    this.gridVisible = !this.gridVisible;
    if (this.gridHelper) this.gridHelper.visible = this.gridVisible;
  }

  toggleAxes() {
    this.axesVisible = !this.axesVisible;
    if (this.axesHelper) this.axesHelper.visible = this.axesVisible;
  }

  // ---------------- INIT ----------------
  private initThree() {
    const container = this.canvasRef.nativeElement;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1220);

    this.camera = new THREE.PerspectiveCamera(
      55,
      container.clientWidth / container.clientHeight,
      0.1,
      7000
    );
    this.camera.position.set(400, 300, 400);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.target.set(0, 0, 0);
    this.controls.update();

    this.addLights();
    this.addGroundAndHelpers();

    this.scene.add(this.floorsGroup);
    this.scene.add(this.wallsGroup);
    this.scene.add(this.itemsGroup);

    this.ro = new ResizeObserver(() => this.onResize());
    this.ro.observe(container);

    this.animate();
  }

  // ---------------- FLOORS (ROOMS) ----------------
  private rebuildFloors(rooms: Room2D[]) {
    this.disposeGroup(this.floorsGroup);

    for (const r of rooms) {
      if (!r.points || r.points.length < 6) continue;

      const geom = this.polygonToShapeGeometry(r.points);
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(this.safeColor(r.floorColor, 0x1f2937)),
        roughness: 0.95,
        metalness: 0.0
      });

      const mesh = new THREE.Mesh(geom, mat);
      mesh.rotation.x = -Math.PI / 2; // put on ground (XZ)
      mesh.receiveShadow = true;

      this.floorsGroup.add(mesh);
    }
  }

  private polygonToShapeGeometry(points: number[]) {
    // points are [x,y,...] in 2D; we convert to a flat triangulated geometry
    // earcut expects flat vertices: [x0,y0,x1,y1,...]
    const verts = points.slice();
    const indices = earcut(verts);

    const pos: number[] = [];
    for (let i = 0; i < verts.length; i += 2) {
      const x = verts[i];
      const z = verts[i + 1];
      pos.push(x, 0, z);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }

  // ---------------- ITEMS (FURNITURE) ----------------
  private rebuildItems(items: Item2D[]) {
    this.disposeGroup(this.itemsGroup);

    for (const it of items) {
      const mesh = this.createItemMesh(it);
      this.itemsGroup.add(mesh);
    }
  }

  private createItemMesh(it: Item2D) {
    const color = new THREE.Color(it.color || '#94a3b8');

    // heights per kind
    const h = this.itemHeight(it.kind);

    const geom = new THREE.BoxGeometry(it.w, h, it.h);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.0 });
    const mesh = new THREE.Mesh(geom, mat);

    mesh.castShadow = true;
    mesh.receiveShadow = true;

    mesh.position.set(it.x, h / 2, it.y);

    const rad = THREE.MathUtils.degToRad(it.rotation || 0);
    mesh.rotation.y = -rad;

    // add small top marker for fans
    if (it.kind === 'fan') {
      const blade = new THREE.Mesh(
        new THREE.CylinderGeometry(it.w * 0.45, it.w * 0.45, 4, 20),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 })
      );
      blade.position.y = h * 0.45;
      mesh.add(blade);
    }

    return mesh;
  }

  private itemHeight(kind: Item2D['kind']) {
    switch (kind) {
      case 'bed': return 35;
      case 'sofa': return 45;
      case 'table': return 35;
      case 'fan': return 20;
      case 'cooler': return 65;
      case 'fridge': return 120;
      default: return 40;
    }
  }

  // ---------------- WALLS + OPENINGS ----------------
  private rebuildWalls(walls: Wall2D[], openings: Opening2D[]) {
    this.disposeGroup(this.wallsGroup);

    for (const wall of walls) {
      const ops = openings
        .filter(o => o.wallId === wall.id)
        .sort((a, b) => a.offset - b.offset);

      const meshes = this.createWallWithOpenings(wall, ops);
      for (const m of meshes) this.wallsGroup.add(m);
    }
  }

  private createWallWithOpenings(w: Wall2D, ops: Opening2D[]): THREE.Mesh[] {
    const wallHeight = w.height || 120;
    const thickness = w.thickness || 12;

    const x1 = w.x1, z1 = w.y1;
    const x2 = w.x2, z2 = w.y2;

    const dx = x2 - x1;
    const dz = z2 - z1;
    const L = Math.max(1, Math.hypot(dx, dz));
    const angle = Math.atan2(dz, dx);

    const ux = dx / L;
    const uz = dz / L;

    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(w.color || '#ffffff'),
      roughness: 0.85,
      metalness: 0.0
    });

    const makeSeg = (start: number, end: number, yBottom: number, yTop: number) => {
      const len = end - start;
      const h = yTop - yBottom;
      if (len < 0.5 || h < 0.5) return null;

      const geom = new THREE.BoxGeometry(len, h, thickness);
      const mesh = new THREE.Mesh(geom, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const mid = (start + end) / 2;
      const cx = x1 + ux * mid;
      const cz = z1 + uz * mid;

      mesh.position.set(cx, yBottom + h / 2, cz);
      mesh.rotation.y = -angle;
      return mesh;
    };

    if (!ops.length) {
      const one = makeSeg(0, L, 0, wallHeight);
      return one ? [one] : [];
    }

    const result: THREE.Mesh[] = [];
    let cursor = 0;

    for (const o of ops) {
      const half = o.width / 2;
      const a = Math.max(0, o.offset - half);
      const b = Math.min(L, o.offset + half);

      const left = makeSeg(cursor, a, 0, wallHeight);
      if (left) result.push(left);

      if (o.kind === 'door') {
        const holeTop = Math.min(wallHeight, o.bottom + o.height);
        if (holeTop < wallHeight) {
          const top = makeSeg(a, b, holeTop, wallHeight);
          if (top) result.push(top);
        }
      } else {
        const y0 = Math.max(0, o.bottom);
        const y1 = Math.min(wallHeight, o.bottom + o.height);

        if (y0 > 0) {
          const bottom = makeSeg(a, b, 0, y0);
          if (bottom) result.push(bottom);
        }
        if (y1 < wallHeight) {
          const top = makeSeg(a, b, y1, wallHeight);
          if (top) result.push(top);
        }
      }

      cursor = b;
    }

    const right = makeSeg(cursor, L, 0, wallHeight);
    if (right) result.push(right);

    return result;
  }

  // ---------------- ENVIRONMENT ----------------
  private addGroundAndHelpers() {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(5000, 5000),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    this.gridHelper = new THREE.GridHelper(5000, 140, 0x334155, 0x1f2937);
    this.gridHelper.visible = this.gridVisible;
    this.scene.add(this.gridHelper);

    this.axesHelper = new THREE.AxesHelper(200);
    this.axesHelper.visible = this.axesVisible;
    this.scene.add(this.axesHelper);
  }

  private addLights() {
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.45));

    const sun = new THREE.DirectionalLight(0xffffff, 0.9);
    sun.position.set(600, 900, 300);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);

    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 5000;

    const cam = sun.shadow.camera as THREE.OrthographicCamera;
    cam.left = -1200; cam.right = 1200; cam.top = 1200; cam.bottom = -1200;

    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0x93c5fd, 0.25);
    fill.position.set(-500, 300, -400);
    this.scene.add(fill);
  }

  // ---------------- LOOP ----------------
  private animate = () => {
    this.rafId = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  private onResize() {
    const container = this.canvasRef.nativeElement;
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  // ---------------- DISPOSE ----------------
  private disposeGroup(group: THREE.Group) {
    const children = [...group.children];
    for (const child of children) {
      group.remove(child);
      const mesh = child as THREE.Mesh;

      (mesh.geometry as any)?.dispose?.();

      const mat = (mesh.material as any);
      if (Array.isArray(mat)) mat.forEach(m => m?.dispose?.());
      else mat?.dispose?.();
    }
  }

  private safeColor(css: string | undefined, fallback: number) {
    if (!css) return fallback;
    // If css is rgba(...) it won’t parse to THREE.Color.
    // We try hex first; otherwise fallback.
    if (css.startsWith('#')) return css;
    return fallback;
  }
}
