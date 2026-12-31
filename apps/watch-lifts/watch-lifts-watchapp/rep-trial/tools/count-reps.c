// Runs the watch's own counter over recorded sets, to try a change to it:
//   gcc -std=c99 -Isrc/c tools/count-reps.c src/c/rep-count.c -o /tmp/count-reps
//   /tmp/count-reps <folder>/*.csv
#include <stdio.h>

#include "rep-count.h"

#define MAX_SAMPLES 7500

int main(int argc, char **argv) {
  static RepSample samples[MAX_SAMPLES];
  for (int i = 1; i < argc; i++) {
    FILE *file = fopen(argv[i], "r");
    if (file == NULL) {
      perror(argv[i]);
      return 1;
    }
    size_t count = 0;
    while (count < MAX_SAMPLES &&
           fscanf(file, "%hd,%hd,%hd", &samples[count].x, &samples[count].y, &samples[count].z) ==
             3) {
      count++;
    }
    fclose(file);
    RepCount reps;
    rep_count(samples, count, &reps);
    printf("%s: %d reps; seconds up:", argv[i], reps.count);
    for (int r = 0; r < reps.count; r++) {
      printf(" %.2f", (double)(reps.reps[r].up_end - reps.reps[r].up_start) / REP_SAMPLE_HZ);
    }
    printf("\n");
  }
  return 0;
}
