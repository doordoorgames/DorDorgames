import { useEffect, useState } from "react";
import { useLocation, useParams } from "wouter";
import { Layout } from "@/components/layout";
import {
  getGetAuthMeQueryKey,
  useGetAuthMe,
  useJoinRoom,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { motion } from "framer-motion";

export default function Join() {
  const [, setLocation] = useLocation();
  const params = useParams();
  const initialCode = params.code || "";
  
  const [code, setCode] = useState(initialCode);
  const [nickname, setNickname] = useState("");
  
  const joinRoom = useJoinRoom();
  const { data: account } = useGetAuthMe({
    query: { queryKey: getGetAuthMeQueryKey(), retry: false },
  });
  const { toast } = useToast();

  useEffect(() => {
    if (!nickname && account?.fullName) {
      setNickname(account.fullName.slice(0, 15));
    }
  }, [account?.fullName, nickname]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code || !nickname) {
      toast({ title: "ERROR", description: "ENTER CODE AND NICKNAME", variant: "destructive" });
      return;
    }
    
    joinRoom.mutate({ code, data: { nickname } }, {
      onSuccess: () => {
        setLocation(`/room/${code}`);
      },
      onError: (err: any) => {
        toast({ 
          title: "ACCESS DENIED", 
          description: err.message || "Failed to join room", 
          variant: "destructive" 
        });
      }
    });
  };

  return (
    <Layout>
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        className="flex flex-col items-center justify-center min-h-[70vh]"
      >
        <div className="w-full max-w-sm space-y-8">
          <div className="text-center space-y-4">
            <h1 className="font-mono text-3xl text-primary animate-glow-pulse">JOIN ROOM</h1>
            <p className="arabic-text text-muted-foreground text-sm">انضم إلى الغرفة</p>
          </div>

          <form onSubmit={handleJoin} className="space-y-6">
            {account && <p className="text-center font-mono text-xs text-muted-foreground">Signed in as {account.fullName}</p>}
            <div className="space-y-4">
              <div>
                <input
                  type="text"
                  placeholder="ROOM CODE / رمز الغرفة"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  className="nt-field uppercase"
                  maxLength={6}
                />
              </div>
              
              <div>
                <input
                  type="text"
                  placeholder="NICKNAME / الاسم المستعار"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  className="nt-field"
                  maxLength={15}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={joinRoom.isPending}
              className="nt-btn nt-pink w-full"
            >
              {joinRoom.isPending ? "CONNECTING..." : "ENTER / دخول"}
            </button>
          </form>
        </div>
      </motion.div>
    </Layout>
  );
}

