// Linux/x86-64. Run after DSH's filesystem rules and before any user code.
// Also isolate IPC and signals, even when the platform supplies a single UID.
#define _GNU_SOURCE
#include <errno.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>
#include <sys/socket.h>
#include <sys/ioctl.h>
void supply_terminals(int);

static void fail(const char *stage) {
  perror(stage);
  _exit(125);
}

#define DENY(op) BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K, SYS_##op, 0, 1), \
  BPF_STMT(BPF_RET|BPF_K, SECCOMP_RET_ERRNO|EPERM)
static void confine(void) {
  // landlock_create_ruleset, landlock_restrict_self. Some build images
  // ship headers predating the ABI 6 scope bits. Never skip either scope.
  struct { uint64_t fs, net, scoped; } rules = {0,0,3};
  if (prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)) fail("no_new_privs");
  int fd = syscall(444,&rules,sizeof(rules),0);
  if (fd < 0 || syscall(446,fd,0)) fail("landlock_scope");
  close(fd);
  struct sock_filter filter[] = {
    BPF_STMT(BPF_LD|BPF_W|BPF_ABS, offsetof(struct seccomp_data, arch)),
    BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K, AUDIT_ARCH_X86_64, 1, 0),
    BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_KILL_PROCESS),
    BPF_STMT(BPF_LD|BPF_W|BPF_ABS, offsetof(struct seccomp_data, nr)),
    BPF_JUMP(BPF_JMP|BPF_JGE|BPF_K, 0x40000000, 0, 1),
    BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|ENOSYS),
    DENY(ptrace), DENY(process_vm_readv), DENY(process_vm_writev),
    DENY(open_by_handle_at), DENY(name_to_handle_at),
    DENY(io_uring_setup), DENY(perf_event_open), DENY(bpf), DENY(userfaultfd),
    DENY(keyctl), DENY(request_key), DENY(add_key), DENY(kcmp),
    DENY(mount), DENY(umount2), DENY(pivot_root), DENY(setns), DENY(unshare),
    DENY(shmget), DENY(shmat), DENY(shmctl), DENY(semget), DENY(semop),
    DENY(semctl), DENY(semtimedop), DENY(msgget), DENY(msgsnd), DENY(msgrcv),
    DENY(msgctl), DENY(mq_open), DENY(mq_unlink), DENY(inotify_add_watch),
    DENY(fanotify_init), DENY(quotactl), DENY(reboot), DENY(swapon), DENY(swapoff),
    DENY(ioperm), DENY(iopl), DENY(syslog), DENY(vhangup),
#ifdef SYS_pidfd_getfd
    DENY(pidfd_getfd),
#endif
#ifdef SYS_process_madvise
    DENY(process_madvise),
#endif
#ifdef SYS_process_mrelease
    DENY(process_mrelease),
#endif
    // A process may query/set its own limits, never those of another account.
    BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K, SYS_prlimit64,0,3),
    BPF_STMT(BPF_LD|BPF_W|BPF_ABS, offsetof(struct seccomp_data, args[0])),
    BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K, 0,1,0),
    BPF_STMT(BPF_RET|BPF_K, SECCOMP_RET_ERRNO|EPERM),
    BPF_STMT(BPF_RET|BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog prog = {sizeof(filter)/sizeof(filter[0]),filter};
  if (prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&prog)) fail("seccomp");
}

static volatile sig_atomic_t closing;
static void requested(int sig) { (void)sig; closing=1; }

// Keep a trusted subreaper outside the sandbox. Only its direct children
// are signalled. Detached jobs are adopted here when their parents exit.
static void reap_all(void) {
  char path[96];
  snprintf(path,sizeof path,"/proc/self/task/%d/children",getpid());
  for (;;) {
    int status;
    pid_t pid;
    do { pid=waitpid(-1,&status,WNOHANG); } while (pid>0);
    if (pid==-1 && errno==ECHILD) return;
    FILE *fp=fopen(path,"r");
    if (!fp) fail("reaper");
    int child;
    while (fscanf(fp,"%d",&child)==1) if (child>1) kill(child,SIGKILL);
    fclose(fp);
    usleep(20000);
  }
}

static int supervise(char **command) {
  const pid_t owner=getppid();
  struct sigaction sa={.sa_handler=requested};
  if (sigaction(SIGTERM,&sa,NULL) || sigaction(SIGINT,&sa,NULL) ||
      prctl(PR_SET_CHILD_SUBREAPER,1) || prctl(PR_SET_PDEATHSIG,SIGTERM) ||
      getppid()!=owner || access("/proc/self/task",R_OK)) fail("supervisor");
  int pair[2];
  if (socketpair(AF_UNIX,SOCK_SEQPACKET|SOCK_CLOEXEC,0,pair)) fail("terminal socket");
  pid_t pid=fork();
  if (pid<0) fail("fork");
  if (!pid) {
    signal(SIGTERM,SIG_DFL);
    signal(SIGINT,SIG_DFL);
    if (prctl(PR_SET_PDEATHSIG,SIGKILL) || getppid()==1) _exit(125);
    if (dup2(pair[1],99)!=99 || setenv("HARNESS_PTY","1",1)) fail("terminal channel");
    execv(command[0],command);
    fail("launcher");
  }
  close(pair[1]);
  pid_t supplier=fork();
  if (supplier<0) { kill(pid,SIGKILL); fail("terminal supplier"); }
  if (!supplier) supply_terminals(pair[0]);
  close(pair[0]);
  int status=0;
  for (;;) {
    if (closing) {
      kill(pid,SIGTERM);
      for (int i=0; i<90; ++i) {
        if (waitpid(pid,&status,WNOHANG)==pid) goto cleanup;
        usleep(50000);
      }
      kill(pid,SIGKILL);
    }
    pid_t found=waitpid(-1,&status,0);
    if (found==pid || (found<0 && errno!=EINTR)) break;
  }
cleanup:
  // Closing the DSH endpoint normally ends the PTY supplier immediately.
  for (int i=0;i<5 && waitpid(supplier,NULL,WNOHANG)==0;i++) usleep(10000);
  reap_all();
  return WIFEXITED(status)?WEXITSTATUS(status):128+WTERMSIG(status);
}
int main(int argc,char **argv) {
  if (argc<3) return 125;
  if (!strcmp(argv[1],"supervise")) return supervise(argv+2);
  if (!strcmp(argv[1],"terminal")) {
    if (ioctl(0,TIOCSCTTY,0)) fail("terminal");
    execvp(argv[2],argv+2);
    fail("terminal command");
  }
  if (strcmp(argv[1],"confine")) return 125;
  confine();
  execv(argv[2],argv+2);
  fail("exec");
}
