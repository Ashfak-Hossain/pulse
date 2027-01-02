// Two vertices and the weight of the edge between them
export type WeightedEdge = readonly [a: number, b: number, weight: number];

// Far above any distance in metres, and low enough that sums of prices stay exact
const MAX_WEIGHT = 2 ** 50;

// Picks edges that share no vertex and have the largest total weight. Vertices are 0 to
// vertexCount − 1; each pair of vertices may appear once, and weights are whole numbers.
//
// Taking the heaviest edge first isn't enough: with weights 6, 10, 6 along a path, the 10 blocks
// both 6s and loses 2. The fix is an augmenting path: a path between two unmatched vertices whose
// edges are alternately outside and inside the matching. Swapping them gains one pair. Odd cycles
// make such a path easy to miss: going round one way makes a vertex outer, going round the other
// way makes it inner. Edmonds' idea is to shrink the cycle into one node, a blossom, and go on.
//
// Prices make it work for weights. Every vertex starts with the same price, just high enough to
// cover the heaviest edge, and only edges whose ends cost exactly their weight (slack 0) may be
// used. When the search is stuck, prices move by the smallest amount that lets it continue.
//
// Why the result is the best: the prices around an edge always cover its weight, so no matching
// can weigh more than all prices together. Once unmatched vertices cost nothing, ours weighs
// exactly that much.
//
// Cost: O(V³). The method is from Zvi Galil, "Efficient Algorithms for Finding Maximum Matching
// in Graphs" (ACM Computing Surveys, 1986). The steps follow Joris van Rantwijk's Python version
// (https://jorisvr.nl/article/maximum-matching), also part of NetworkX; see LICENSE-networkx.txt.
//
// Returns pairs of vertices, smaller first, sorted.
export function maxWeightMatching(
  vertexCount: number,
  edges: readonly WeightedEdge[],
): Array<[number, number]> {
  const vertices = buildGraph(vertexCount, edges);
  new Matcher(vertices).run();

  return vertices.flatMap((v): Array<[number, number]> =>
    v.match && v.index < v.match.to.index ? [[v.index, v.match.to.index]] : [],
  );
}

// An edge seen from one of its ends. `back` is the same edge seen from the other end.
class Arc {
  readonly back: Arc;

  constructor(
    readonly from: Vertex,
    readonly to: Vertex,
    readonly weight: number,
    back?: Arc,
  ) {
    this.back = back ?? new Arc(to, from, weight, this);
  }
}

// Where a node stands in the search trees. Trees grow from every unmatched vertex. Going down a
// tree, edges outside and inside the matching take turns: the root is outer, its children are
// inner, their partners are outer again. Only the label of a top node counts.
type Label = 'none' | 'outer' | 'inner';

interface NodeState {
  label: Label;
  // The arc from the parent in the tree into this node; null for a root
  enteredBy: Arc | null;
  // The arc with the least slack to another outer node, kept for outer nodes only
  closestToOuter: Arc | null;
  // The blossom directly around this node
  enclosing: Blossom | null;
  // Vertex prices count double, so half steps stay whole numbers; blossom prices don't
  price: number;
  // Every vertex in this node, kept because nested blossoms are slow to walk again and again
  readonly vertices: readonly Vertex[];
}

class Vertex implements NodeState {
  readonly kind = 'vertex';
  readonly vertices: readonly Vertex[] = [this];
  readonly arcs: Arc[] = [];
  // The outermost node that contains this vertex: itself, or a blossom
  top: Node = this;
  // The matched edge, seen from here
  match: Arc | null = null;
  // The arc with the least slack from any outer vertex to this one
  closestFromOuter: Arc | null = null;

  label: Label = 'none';
  enteredBy: Arc | null = null;
  closestToOuter: Arc | null = null;
  enclosing: Blossom | null = null;

  constructor(
    readonly index: number,
    public price: number,
  ) {}
}

// An odd cycle of nodes, treated as one node. All its children are matched to each other except
// the base, which comes first.
interface Blossom extends NodeState {
  readonly kind: 'blossom';
  children: Node[];
  // links[i] goes from children[i] to the next child; the last one goes back to the base
  links: Arc[];
  // The best arc to each node that was outer when this blossom formed; null if it formed in an
  // earlier stage. Nodes that turn outer later keep the arc on their own side.
  outerArcs: Arc[] | null;
}

type Node = Vertex | Blossom;

class Matcher {
  private readonly vertices: readonly Vertex[];
  // Blossoms that are not inside another one
  private readonly topBlossoms = new Set<Blossom>();
  // Outer vertices whose arcs still have to be looked at, in any order
  private toScan: Vertex[] = [];

  constructor(vertices: readonly Vertex[]) {
    this.vertices = vertices;
  }

  // Every stage that succeeds matches two more vertices, so there are at most V / 2 + 1
  run(): void {
    while (this.runStage());
  }

  // Searches for one augmenting path and uses it. False means the matching is already optimal.
  private runStage(): boolean {
    this.startTrees();

    let bridge = this.growTrees();
    while (!bridge) {
      if (!this.adjustPrices()) return false;
      bridge = this.growTrees();
    }

    this.augment(bridge);
    return true;
  }

  private startTrees(): void {
    this.toScan = [];
    for (const vertex of this.vertices) vertex.closestFromOuter = null;

    const topNodes = this.topNodes();
    topNodes.forEach(clearLabel);
    for (const node of topNodes) {
      if (!baseOf(node).match) this.labelOuter(node, null);
    }
  }

  // Follows edges without slack from the outer vertices. Returns the edge that joins two
  // different trees, or null when no such edge is left.
  private growTrees(): Arc | null {
    for (let vertex = this.toScan.pop(); vertex; vertex = this.toScan.pop()) {
      for (const arc of vertex.arcs) {
        // Read again for every arc, because shrinking a cycle changes it
        const from = vertex.top;
        const to = arc.to.top;
        if (from === to) continue;

        if (to.label !== 'outer') {
          arc.to.closestFromOuter = lessSlack(arc.to.closestFromOuter, arc);
          if (to.label === 'none' && slack(arc) === 0) this.labelInner(arc);
        } else if (slack(arc) > 0) {
          from.closestToOuter = lessSlack(from.closestToOuter, arc);
        } else {
          const base = commonAncestor(from, to);
          if (!base) return arc;
          this.shrink(base, arc);
        }
      }
    }
    return null;
  }

  private labelOuter(node: Node, enteredBy: Arc | null): void {
    node.label = 'outer';
    node.enteredBy = enteredBy;
    this.toScan.push(...node.vertices);
  }

  // A node without a label is always matched, so its partner joins the tree with it
  private labelInner(arc: Arc): void {
    const node = arc.to.top;
    node.label = 'inner';
    node.enteredBy = arc;

    const match = baseOf(node).match;
    if (match) this.labelOuter(match.to.top, match);
  }

  // `arc` joins two outer nodes of one tree, which closes an odd cycle through their common
  // ancestor `base`. The cycle becomes a single outer node.
  private shrink(base: Node, arc: Arc): void {
    const down = pathUpTo(base, arc.from.top);
    const up = pathUpTo(base, arc.to.top);
    const children = [base, ...down.nodes.reverse(), ...up.nodes];
    const links = [...down.entries.reverse(), arc, ...up.entries.map((entry) => entry.back)];

    const blossom: Blossom = {
      kind: 'blossom',
      label: 'outer',
      enteredBy: base.enteredBy,
      closestToOuter: null,
      enclosing: null,
      price: 0,
      vertices: children.flatMap((child) => child.vertices),
      children,
      links,
      outerArcs: null,
    };

    for (const child of children) {
      child.enclosing = blossom;
      if (child.kind === 'blossom') this.topBlossoms.delete(child);
      // Inner vertices become outer now, so their arcs count for the first time
      if (child.label === 'inner') this.toScan.push(...child.vertices);
      for (const vertex of child.vertices) vertex.top = blossom;
    }
    this.topBlossoms.add(blossom);

    blossom.outerArcs = bestArcsToOuterNodes(blossom);
    blossom.closestToOuter = blossom.outerArcs.reduce<Arc | null>(lessSlack, null);
  }

  // Moves the prices by the smallest step that gives the search something new: outer vertices get
  // cheaper, inner ones dearer. Blossom prices move the other way, so edges inside a blossom keep
  // their slack. Returns false when unmatched vertices are free, which ends the whole search.
  private adjustPrices(): boolean {
    // Unmatched vertices are always outer and always the cheapest
    let step = Infinity;
    for (const vertex of this.vertices) step = Math.min(step, vertex.price);
    let next: Arc | Blossom | null = null;

    for (const vertex of this.vertices) {
      const arc = vertex.closestFromOuter;
      if (vertex.top.label === 'none' && arc && slack(arc) < step) {
        step = slack(arc);
        next = arc;
      }
    }
    for (const node of this.topNodes()) {
      if (node.label === 'outer' && node.closestToOuter) {
        // Both ends get cheaper, so the slack shrinks twice as fast. It is always even: all roots
        // cost the same, and an edge without slack joins two even prices or two odd ones.
        const half = slack(node.closestToOuter) / 2;
        if (half < step) {
          step = half;
          next = node.closestToOuter;
        }
      } else if (node.label === 'inner' && node.kind === 'blossom' && node.price < step) {
        step = node.price;
        next = node;
      }
    }

    for (const vertex of this.vertices) {
      if (vertex.top.label === 'outer') vertex.price -= step;
      else if (vertex.top.label === 'inner') vertex.price += step;
    }
    for (const blossom of this.topBlossoms) {
      if (blossom.label === 'outer') blossom.price += step;
      else if (blossom.label === 'inner') blossom.price -= step;
    }

    if (!next) return false;
    // An arc has no slack any more, so look at its vertex again
    if (next instanceof Arc) this.toScan.push(next.from);
    else this.openInner(next);
    return true;
  }

  // An inner blossom whose price reached 0 opens in the middle of a stage: its children become
  // top nodes again. The tree ran through it from the child it was entered by to its base, so the
  // children on the even way between those two take over its place in the tree. The others leave
  // the tree; if an outer vertex already reaches one without slack, the next price step is 0 and
  // brings it back.
  //
  // Nothing opens between stages. A blossom that is left with price 0 opens here, with a step of
  // 0, if it ever turns inner.
  private openInner(blossom: Blossom): void {
    this.topBlossoms.delete(blossom);
    for (const child of blossom.children) {
      child.enclosing = null;
      clearLabel(child);
      if (child.kind === 'blossom') this.topBlossoms.add(child);
      for (const vertex of child.vertices) vertex.top = child;
    }

    let entry = blossom.enteredBy;
    if (!entry) return;
    const { nodes, arcs } = evenWayToBase(blossom, entry.to.top);
    for (let i = 1; i < arcs.length; i += 2) {
      this.labelInner(entry);
      entry = arcs[i] ?? entry;
    }

    // The base's partner is outside the blossom and already in the tree
    const base = nodes.at(-1);
    if (base) {
      base.label = 'inner';
      base.enteredBy = entry;
    }
  }

  // `bridge` joins two trees. The path from root to root through it starts and ends unmatched, so
  // swapping its edges matches both roots.
  private augment(bridge: Arc): void {
    for (const start of [bridge, bridge.back]) {
      let arc: Arc | null = start;
      while (arc) {
        const outer: Node = arc.from.top;
        moveBase(outer, arc.from);
        arc.from.match = arc;

        const inner: Node | undefined = outer.enteredBy?.from.top;
        const entry: Arc | null = inner?.enteredBy ?? null;
        if (inner && entry) {
          moveBase(inner, entry.to);
          entry.to.match = entry.back;
        }
        arc = entry;
      }
    }
  }

  private topNodes(): Node[] {
    return [...this.vertices.filter((vertex) => vertex.top === vertex), ...this.topBlossoms];
  }
}

function buildGraph(vertexCount: number, edges: readonly WeightedEdge[]): Vertex[] {
  const highest = edges.reduce((max, [, , weight]) => Math.max(max, weight), 0);
  const vertices = Array.from({ length: vertexCount }, (_, index) => new Vertex(index, highest));

  for (const [a, b, weight] of edges) {
    const from = vertices[a];
    const to = vertices[b];
    if (!from || !to || from === to || !Number.isInteger(weight) || Math.abs(weight) > MAX_WEIGHT) {
      throw new RangeError(`Not a usable edge: ${a} to ${b} with weight ${weight}`);
    }
    const arc = new Arc(from, to, weight);
    from.arcs.push(arc);
    to.arcs.push(arc.back);
  }
  return vertices;
}

// How far the prices of both ends are above the weight of the edge. Vertex prices count double, so
// the weight does too. Blossom prices are left out: only ask for edges between two top nodes.
function slack(arc: Arc): number {
  return arc.from.price + arc.to.price - 2 * arc.weight;
}

// Keeps the first one when they are equal
function lessSlack(best: Arc | null, arc: Arc): Arc {
  return best && slack(best) <= slack(arc) ? best : arc;
}

function clearLabel(node: Node): void {
  node.label = 'none';
  node.enteredBy = null;
  node.closestToOuter = null;
  if (node.kind === 'blossom') node.outerArcs = null;
}

// The one vertex of a node that is not matched inside it
function baseOf(node: Node): Vertex {
  let inside = node;
  while (inside.kind === 'blossom') inside = firstChild(inside);
  return inside;
}

function firstChild(blossom: Blossom): Node {
  const [base] = blossom.children;
  if (!base) throw new Error('A blossom always has children');
  return base;
}

// The next outer node on the way to the root, or null at the root
function outerAbove(node: Node): Node | null {
  return node.enteredBy?.from.top.enteredBy?.from.top ?? null;
}

// Where the ways from two outer nodes to their roots meet; null if they are in different trees.
// They can only meet at an outer node, because an inner one has a single child. Takes turns
// between the two, so the work is limited by the size of the new blossom.
function commonAncestor(a: Node, b: Node): Node | null {
  const seen = new Set<Node>();
  let current: Node | null = a;
  let other: Node | null = b;

  while (current) {
    if (seen.has(current)) return current;
    seen.add(current);
    current = outerAbove(current);
    if (other) [current, other] = [other, current];
  }
  return null;
}

// The nodes from `start` up the tree to just below `ancestor`, and the arc into each of them
function pathUpTo(ancestor: Node, start: Node): { nodes: Node[]; entries: Arc[] } {
  const nodes: Node[] = [];
  const entries: Arc[] = [];
  let node = start;
  while (node !== ancestor && node.enteredBy) {
    nodes.push(node);
    entries.push(node.enteredBy);
    node = node.enteredBy.from.top;
  }
  return { nodes, entries };
}

// For each outer node next to the blossom, the arc to it with the least slack. Children that
// formed in this stage already have such a list, which keeps a stage at O(V²).
function bestArcsToOuterNodes(blossom: Blossom): Arc[] {
  const best = new Map<Node, Arc>();
  for (const child of blossom.children) {
    const known = child.kind === 'blossom' ? child.outerArcs : null;
    for (const arc of known ?? child.vertices.flatMap((vertex) => vertex.arcs)) {
      const to = arc.to.top;
      if (to === blossom || to.label !== 'outer') continue;
      best.set(to, lessSlack(best.get(to) ?? null, arc));
    }
  }
  return [...best.values()];
}

// The way around the blossom from a child to the base that has an even number of links. arcs[i]
// goes from nodes[i] to nodes[i + 1]; arcs 0, 2, 4… are matched and 1, 3, 5… are not.
function evenWayToBase(blossom: Blossom, child: Node): { nodes: Node[]; arcs: Arc[] } {
  const { children, links } = blossom;
  const at = children.indexOf(child);

  if (at % 2 === 1) {
    return { nodes: [...children.slice(at), firstChild(blossom)], arcs: links.slice(at) };
  }
  return {
    nodes: children.slice(0, at + 1).reverse(),
    arcs: links
      .slice(0, at)
      .reverse()
      .map((link) => link.back),
  };
}

// Makes `vertex` the base of its node, so that it can be matched outside. Inside, matched and
// unmatched links swap on the even way from the vertex to the old base. Writing the new matches is
// enough, since they replace the old ones; the caller matches `vertex` itself.
function moveBase(node: Node, vertex: Vertex): void {
  if (node.kind === 'vertex') return;

  let child: Node = vertex;
  while (child.enclosing && child.enclosing !== node) child = child.enclosing;
  moveBase(child, vertex);

  const { nodes, arcs } = evenWayToBase(node, child);
  for (let i = 1; i < arcs.length; i += 2) {
    const arc = arcs[i];
    const from = nodes[i];
    const to = nodes[i + 1];
    if (!arc || !from || !to) continue; // never happens, but the compiler can't know
    moveBase(from, arc.from);
    moveBase(to, arc.to);
    arc.from.match = arc;
    arc.to.match = arc.back;
  }

  const at = node.children.indexOf(child);
  node.children = [...node.children.slice(at), ...node.children.slice(0, at)];
  node.links = [...node.links.slice(at), ...node.links.slice(0, at)];
}
