import { proxyRing } from "@/lib/server/rpc";

export const maxDuration = 60; // proofs take a few seconds
const handle = async (req: Request, { params }: { params: Promise<{ path: string[] }> }) => proxyRing(req, (await params).path.join("/"));
export { handle as GET, handle as POST };
