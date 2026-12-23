// PTYs must be private even on a host with one UID. A socket pair connects
// one account's DSH to a supplier of fresh PTY pairs. No path, UID, command,
// arguments, or file descriptor from the caller are accepted by the supplier.
#define _GNU_SOURCE
#include <sys/socket.h>
#include <sys/ioctl.h>
#include <sys/prctl.h>
#include <stdint.h>
#include <signal.h>
#include <errno.h>
#include <unistd.h>
#include <fcntl.h>
#include <stdlib.h>
#include <string.h>
#include <poll.h>
#include <pty.h>

#define PTY_SOCKET 99
struct reply {
  char ok;
  struct iovec iov;
  struct msghdr msg;
  union { struct cmsghdr align; unsigned char buf[CMSG_SPACE(2*sizeof(int))]; } control;
};

static void init(struct reply *r) {
  memset(r,0,sizeof(*r));
  r->iov.iov_base=&r->ok;
  r->iov.iov_len=1;
  r->msg.msg_iov=&r->iov;
  r->msg.msg_iovlen=1;
  r->msg.msg_control=r->control.buf;
  r->msg.msg_controllen=sizeof(r->control.buf);
}

// Called only by the trusted supervisor. Only our end of the socket and
// newly allocated terminals are needed here. This process never runs commands.
void supply_terminals(int socket) {
  signal(SIGTERM,SIG_DFL);
  if (prctl(PR_SET_PDEATHSIG,SIGKILL) || getppid()==1 || chdir("/")) _exit(1);
  clearenv();
  close(0); close(1); close(2);
  struct winsize sz;
  while (recv(socket,&sz,sizeof(sz),0)==sizeof(sz)) {
    struct reply r;
    init(&r);
    int pair[2];
    if (openpty(&pair[0],&pair[1],NULL,NULL,&sz)) {
      if (send(socket,"0",1,MSG_NOSIGNAL)!=1) break;
      continue;
    }
    r.ok='1';
    struct cmsghdr *c=CMSG_FIRSTHDR(&r.msg);
    c->cmsg_level=SOL_SOCKET;
    c->cmsg_type=SCM_RIGHTS;
    c->cmsg_len=CMSG_LEN(sizeof(pair));
    memcpy(CMSG_DATA(c),pair,sizeof(pair));
    int n=sendmsg(socket,&r.msg,MSG_NOSIGNAL);
    close(pair[0]); close(pair[1]);
    if (n!=1) break;
  }
  _exit(0);
}

// Loaded by the confined Node process. The socket and every pair are
// close-on-exec so user commands inherit only their chosen stdin/out/err.
int get_terminal(int *out,unsigned short cols,unsigned short rows) {
  struct winsize sz={rows,cols,0,0};
  struct reply r;
  init(&r);
  if (fcntl(PTY_SOCKET,F_SETFD,FD_CLOEXEC)<0 ||
      send(PTY_SOCKET,&sz,sizeof(sz),MSG_NOSIGNAL)!=sizeof(sz)) return -1;
  struct pollfd p={PTY_SOCKET,POLLIN,0};
  if (poll(&p,1,2500)<=0 || recvmsg(PTY_SOCKET,&r.msg,MSG_CMSG_CLOEXEC)!=1 || r.ok!='1') return -2;
  struct cmsghdr *c=CMSG_FIRSTHDR(&r.msg);
  if (!c || c->cmsg_level!=SOL_SOCKET || c->cmsg_type!=SCM_RIGHTS ||
      c->cmsg_len!=CMSG_LEN(2*sizeof(int))) return -3;
  memcpy(out,CMSG_DATA(c),2*sizeof(int));
  return 0;
}
