"""RES-11: read the app's trajectory export with PedPy itself, unchanged, and compute the standard measures on it.

usage: python scripts/pedpy/read_export.py <trajectories.txt> <expected people>
Fails (non-zero exit) if PedPy cannot read the file or what it reads disagrees with what was written.
"""
import pathlib
import sys

import pedpy

path = pathlib.Path(sys.argv[1])
expected_people = int(sys.argv[2])
traj = pedpy.load_trajectory_from_txt(trajectory_file=path)
data = traj.data
people = data["id"].nunique()
assert people == expected_people, f"PedPy read {people} people, expected {expected_people}"
assert traj.frame_rate > 0, "no frame rate"
# coordinates are in metres: the test room is 12 m by 8 m
assert data["x"].between(-0.5, 12.5).all() and data["y"].between(-0.5, 8.5).all(), "coordinates outside the room: wrong unit?"
# a measure PedPy computes from the trajectories: individual speeds over a 5-frame window
speed = pedpy.compute_individual_speed(traj_data=traj, frame_step=5, speed_calculation=pedpy.SpeedCalculation.BORDER_SINGLE_SIDED)
assert len(speed) > 0 and speed["speed"].between(0, 3).all(), "speeds outside what people can walk"
# the room leaves together, so most samples are people shuffling in the queue at the door: each person's fastest window is
# the walk before they join it, and that must be a walking pace
walking = speed.groupby("id")["speed"].max()
assert 0.8 < walking.median() < 1.8, f"median walking speed {walking.median():.2f} m/s is not a walking pace"
print(f"PedPy {pedpy.__version__} read {people} people, {data['frame'].nunique()} frames at {traj.frame_rate} fps; "
      f"median walking speed {walking.median():.2f} m/s")
